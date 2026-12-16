# Stellar Integration

## Implemented scope (through Phase 5)

The `src/blockchain/stellar` module provides configuration, wallet signature verification, Horizon
transaction lookup, and a payment-matching helper used for reconciliation:

- Network configuration loaded from validated env vars:
  - `STELLAR_NETWORK` (`testnet`, `mainnet`, `futurenet`)
  - `STELLAR_HORIZON_URL`
  - `STELLAR_NETWORK_PASSPHRASE`
  - `STELLAR_SOROBAN_RPC_URL`
- `StellarClientService.getNetworkInfo()` — returns configured network metadata.
- `StellarClientService.isValidPublicKey(address)` — validates Ed25519 public keys using the
  Stellar SDK `StrKey` helper.
- `StellarClientService.normalizeTransactionHash(value)` — trims/lowercases and validates a
  64-character hexadecimal Stellar transaction hash.
- `StellarClientService.getTransactionWithPayments(hash)` — queries Horizon for a transaction and
  its operations (including failed operations), returning transaction success/source metadata and
  mapped `payment` operations. Horizon `404` responses return `null`; other Horizon failures become
  `503 Service Unavailable`.
- `findMatchingPayment(payments, expectation)` — deterministic matching on transaction success,
  optional `from`/`to` account, exact decimal amount, and asset:
  - native asset requires `asset_type === "native"`;
  - catalog credit assets require matching asset code and issuer (a non-native asset with no issuer
    cannot be confirmed);
  - transaction-intent symbol matching accepts `XLM` for native and otherwise matches the payment
    asset code (non-native).
- `StellarClientService.verifyWalletSignature(address, message, signatureBase64)` — verifies a
  base64-encoded 64-byte **SEP-53** signed message against a Stellar public key using
  `Keypair.fromPublicKey(address).verifyMessage(message, signature)`. Malformed addresses,
  malformed base64, wrong-length signatures, tampered messages and wrong keys all return `false`.
- `WalletsService` implements wallet ownership verification:
  1. `POST /api/v1/wallets` registers a public address with `verified = false`.
  2. `POST /api/v1/wallets/:id/challenge` creates a random 32-byte hex nonce and a challenge
     message bound to app name, Stellar network, wallet address, nonce, issue time and expiry.
     Challenges are persisted in `wallet_verification_challenges` and are single-use; creating a
     new challenge invalidates prior unused ones for that wallet.
  3. The client signs the challenge message locally with the wallet's private key using SEP-53
     (`Keypair.signMessage` or a wallet's sign-message feature).
  4. `POST /api/v1/wallets/:id/verify` verifies the signature, atomically consumes the challenge,
     and sets `verified = true` / `verifiedAt` only on success.
- `WalletAuthService` implements wallet-based authentication:
  1. `POST /api/v1/auth/wallet/challenge` creates a challenge bound to the Stellar address and
     network in `wallet_auth_challenges` (invalidating prior unused challenges for that address).
  2. `POST /api/v1/auth/wallet/login` verifies the SEP-53 signature, consumes the challenge
     atomically, logs into the linked user for an existing wallet (marking an unverified wallet
     verified), or provisions a wallet-only user and verified wallet on first login, then issues a
     JWT.

## Transaction lifecycle and reconciliation

The backend does **not** hold private keys, build, sign, or submit Stellar transactions. Clients
sign transactions locally and report the result through dedicated lifecycle endpoints:

1. Intents start as `PENDING` (`transactions`, `deposits`, `withdrawals`).
2. `POST /transactions/:id/authorize` and `POST /withdrawals/:id/authorize` evaluate deterministic
   risk policy and require explicit `confirm: true`, transitioning allowed outbound intents to
   `AUTHORIZED`. Deposits run deterministic risk evaluation at creation.
3. `POST /:resource/:id/submit` accepts a client-submitted `stellarTxHash` only for `AUTHORIZED`
   withdrawal/transaction intents or `PENDING` deposits, marks the record `SUBMITTED`, records
   `submittedAt`, and enqueues an asynchronous reconciliation job. Hashes are validated and cannot
   be reused by another record.
4. `ReconciliationProcessor` (BullMQ queue `reconciliation`) processes deterministic jobs
   (`reconcile-{resourceType}-{resourceId}`) using `ReconciliationService`:
   - Horizon lookup failures/not-yet-indexed transactions are retried with exponential backoff
     (`RECONCILIATION_MAX_ATTEMPTS`, `RECONCILIATION_BACKOFF_MS`); pending attempts update
     `reconciledAt` and audit `*.reconciled` with outcome `PENDING`;
   - transaction unsuccessful → `FAILED` with a failure reason;
   - transaction successful but no matching payment operation → `FAILED` with a failure reason;
   - matching payment operation found → `CONFIRMED`;
   - already terminal/missing records are skipped idempotently, and exhausted retries leave the
     record `SUBMITTED` for manual reconciliation.
5. Terminal outcomes atomically update the record, audit the outcome, and enqueue/record one
   in-app notification per resource (`dedupeKey: reconciliation:{resourceType}:{resourceId}`).
6. `POST /:resource/:id/reconcile` remains available for manual/on-demand reconciliation using the
   same `ReconciliationService` logic and Horizon lookup:

   Deposit matching requires an incoming payment to the owned wallet address for the deposit asset
   and exact amount. Withdrawal matching requires an outbound payment from the owned wallet address
   to the destination address for the withdrawal asset and exact amount. Transaction matching
   depends on type: `DEPOSIT` matches `to` destination; `WITHDRAWAL`/`TRANSFER` match `from` source
   and `to` destination; `FEE` matches `from` source; other types use provided source/destination
   as requirements.

## Not implemented yet

- Horizon account, balance, payment history, and event indexing workers
- Transaction building, signing, fee estimation, simulation, and submission by the backend
- Soroban RPC contract interaction and contract registry (vault CRUD does not deploy contracts)
- External notification delivery channels (email/push/SMS); notifications are in-app only

## Guardrails

- Wallet ownership is never inferred from an address. A wallet is only marked verified after a
  valid SEP-53 signature over a fresh, unexpired, single-use challenge.
- Private keys and seed phrases are never accepted, stored, or logged by the backend. Clients sign
  challenge messages and transactions locally and submit only signatures/hashes.
- Signature verification proves control of the public key; wallet login issues a JWT only for a
  fresh, unexpired, single-use challenge and never authorizes financial transactions by itself.
- Outbound intents (`transactions`, `withdrawals`) require deterministic risk-policy approval and
  explicit `confirm: true` before a submitted hash is accepted.
- A client-provided transaction hash is never trusted as proof of settlement. `CONFIRMED` status
  requires Horizon to report a successful transaction containing a matching payment operation
  (direction, asset and exact amount).
- Use testnet credentials only in development. Never commit funded mainnet keys.
