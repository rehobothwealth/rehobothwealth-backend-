# API

Base URL: `http://localhost:3000/api/v1`

Interactive docs: `http://localhost:3000/api/docs`  
OpenAPI JSON: `http://localhost:3000/api/docs-json`

## Conventions

- All versioned API routes are under `/api/v1`.
- Authenticated routes require `Authorization: Bearer <accessToken>`.
- Successful responses use `{ success: true, data, timestamp, path, requestId }`.
- Errors use `{ success: false, statusCode, error, message, details?, timestamp, path, requestId }`.
- Every response includes `x-request-id`; clients may send their own (`<= 128` chars).
- Unknown DTO fields are rejected (`forbidNonWhitelisted`); private keys and seed phrases are never
  accepted by any endpoint.

## Implemented endpoints

### Health

`GET /api/v1/health` — public

Returns application info plus PostgreSQL and Redis checks. Returns `200` when all dependencies are
up and `503` when any dependency is down.

### Auth

`POST /api/v1/auth/register` — public

```json
{
  "email": "user@example.com",
  "password": "correct-horse-battery-staple",
  "displayName": "Ada Lovelace"
}
```

Passwords must be 12–128 characters. Returns the public user record (`201`). Duplicate email
returns `409`.

`POST /api/v1/auth/login` — public

```json
{ "email": "user@example.com", "password": "correct-horse-battery-staple" }
```

Returns `{ accessToken, tokenType: "Bearer", expiresIn, user }` (`200`). Invalid credentials return
`401`. Non-active accounts return `403`. Wallet-only accounts have `email: null` and no password, so
they cannot use email/password login.

`POST /api/v1/auth/wallet/challenge` — public; create a login challenge (`201`)

```json
{ "address": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" }
```

Response:

```json
{
  "challengeId": "uuid",
  "address": "G...",
  "message": "RehobothWealth API wallet authentication\nNetwork: testnet\nAddress: G...\nNonce: <64 hex chars>\nIssued At: <ISO>\nExpires At: <ISO>",
  "nonce": "<64 hex chars>",
  "expiresAt": "<ISO>"
}
```

`address` must be a valid Stellar Ed25519 public key (`400` otherwise). The challenge is bound to the
address, configured network, nonce and expiry (`WALLET_CHALLENGE_TTL_SECONDS`, default `300`,
range `60–3600`). Creating a new challenge invalidates previous unused challenges for that address.

`POST /api/v1/auth/wallet/login` — public; verify signature and authenticate (`200`)

```json
{
  "address": "G...",
  "challengeId": "uuid",
  "signature": "<base64-encoded 64-byte SEP-53 signature>",
  "displayName": "Optional name for a new wallet-only account"
}
```

Sign `message` as UTF-8 using SEP-53. Response:

```json
{
  "accessToken": "<jwt>",
  "tokenType": "Bearer",
  "expiresIn": "1h",
  "user": {
    "id": "uuid",
    "email": null,
    "displayName": "Optional name",
    "role": "USER",
    "status": "ACTIVE"
  },
  "wallet": {
    "id": "uuid",
    "address": "G...",
    "label": null,
    "verified": true,
    "verifiedAt": "<ISO>"
  }
}
```

Behavior:

- The challenge must exist for the address, be unused, and be unexpired (`400` otherwise).
- Invalid signatures return `400` and record an `auth.wallet_login_failed` audit event; the
  challenge is not consumed by a failed signature check.
- If the address belongs to an existing wallet, the linked user is logged in; an existing
  unverified wallet is marked verified (`wallet.verified` audit event with `method: "wallet_auth"`).
  If the linked user is not `ACTIVE`, login returns `403`.
- If the address is new, a wallet-only user (`email: null`, no password hash) and verified wallet
  are created atomically, and `displayName` is applied if provided.
- Successful logins consume the challenge atomically and record `auth.wallet_login`.

### Users

`GET /api/v1/users/me` — requires Bearer token

Returns the authenticated user's public profile. Never returns `passwordHash`.

### Wallets

All wallet endpoints require a Bearer token and are scoped to the authenticated user. Accessing
another user's wallet returns `404` to avoid leaking its existence.

`POST /api/v1/wallets` — register an unverified wallet address

```json
{
  "address": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "label": "Main Stellar wallet"
}
```

`address` must be a valid Stellar Ed25519 public key (`G...`); secret seeds (`S...`), malformed
addresses, and extra fields such as private keys are rejected (`400`). Returns the wallet with
`verified: false` and `verifiedAt: null` (`201`). A wallet address can only be registered once
(`409` on duplicate).

`GET /api/v1/wallets` — list the authenticated user's wallets.

`GET /api/v1/wallets/:id` — get one owned wallet (`404` if not found or not owned).

`POST /api/v1/wallets/:id/challenge` — create a single-use ownership challenge (`201`)

Response:

```json
{
  "challengeId": "uuid",
  "walletId": "uuid",
  "address": "G...",
  "message": "RehobothWealth API wallet ownership verification\nNetwork: testnet\nAddress: G...\nNonce: <64 hex chars>\nIssued At: <ISO>\nExpires At: <ISO>",
  "nonce": "<64 hex chars>",
  "expiresAt": "<ISO>"
}
```

The challenge is bound to the wallet address, configured Stellar network, nonce and expiry
(`WALLET_CHALLENGE_TTL_SECONDS`, default `300`, range `60–3600`). Creating a new challenge
invalidates any previous unused challenge for that wallet. A verified wallet returns `409`.

Sign `message` as UTF-8 using SEP-53 (`Keypair.signMessage(message)` in `@stellar/stellar-sdk`,
or the wallet's message-signing API). The backend verifies the signature against the registered
public key; it never needs the private key.

`POST /api/v1/wallets/:id/verify` — verify ownership (`200`)

```json
{
  "challengeId": "uuid",
  "signature": "<base64-encoded 64-byte SEP-53 signature>"
}
```

On success the challenge is consumed atomically and the wallet becomes `verified: true` with
`verifiedAt` set. Invalid signatures, malformed base64, expired challenges and unknown/used
challenges return `400`; verifying an already-verified wallet returns `409`.

Wallet registration and verification events are recorded in `audit_logs`.

### Assets

Assets are a global reference catalog (not user-owned). All routes require a Bearer token. Reads
are available to any authenticated user; mutations require the `ADMIN` role (`403` otherwise).

`GET /api/v1/assets` — list assets. Optional query filters: `symbol`, `network`, `assetType`,
`isActive` (`true`/`false`).

`GET /api/v1/assets/:id` — get an asset (`404` if missing).

`POST /api/v1/assets` — admin only (`201`)

```json
{
  "symbol": "USDC",
  "name": "USD Coin",
  "assetType": "STELLAR_CREDIT",
  "issuer": "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  "contractAddress": null,
  "network": "testnet",
  "decimals": 7,
  "isActive": true
}
```

Validation rules:

- `symbol`: 1–12 alphanumeric characters.
- `name`: 1–100 characters.
- `assetType`: `NATIVE`, `STELLAR_CREDIT`, `FIAT_STABLECOIN`, `TOKENIZED_RWA`, `OTHER`.
- `issuer`: optional valid Stellar public key. Required for `STELLAR_CREDIT`; forbidden for
  `NATIVE`.
- `network`: defaults to the configured Stellar network (`testnet` in development).
- `decimals`: integer 0–18, default `7`.
- `isActive`: boolean, default `true`.

Uniqueness is enforced on `(symbol, issuer, network)` and duplicates return `409` (including
native assets with a null issuer).

`PATCH /api/v1/assets/:id` — admin only; partial update using the same validation rules.

`DELETE /api/v1/assets/:id` — admin only; deletes the asset and returns the deleted record (`200`).
Prefer `PATCH { "isActive": false }` when the asset should remain referenced by historical data.

Asset mutations are recorded in `audit_logs`.

### Portfolios

All portfolio endpoints require a Bearer token. Every query and mutation is scoped to the
authenticated user; another user's portfolio ID returns `404`.

`POST /api/v1/portfolios` — create a portfolio (`201`)

```json
{
  "name": "Retirement",
  "description": "Long-term diversified portfolio",
  "baseCurrency": "USD"
}
```

`name` is 1–100 characters, `description` is optional (max 500), and `baseCurrency` is a 3-letter
code (default `USD`, stored uppercase). Portfolio names are unique per user (`409` for the same
user); different users may use the same name.

`GET /api/v1/portfolios` — list the authenticated user's portfolios.

`GET /api/v1/portfolios/:id` — get one owned portfolio.

`PATCH /api/v1/portfolios/:id` — update `name`, `description`, or `baseCurrency` on an owned
portfolio.

`DELETE /api/v1/portfolios/:id` — delete an owned portfolio and return the deleted record (`200`).

Portfolio mutations are recorded in `audit_logs`.

### Transactions

All transaction endpoints require a Bearer token and are scoped strictly to the authenticated user;
another user's transaction or wallet ID returns `404`. Transaction records use server-controlled
lifecycle statuses:

`PENDING -> AUTHORIZED -> SUBMITTED -> CONFIRMED | FAILED`, with `CANCELLED` allowed from `PENDING`
or `AUTHORIZED`.

`POST /api/v1/transactions` — create a pending transaction intent (`201`)

```json
{
  "type": "DEPOSIT",
  "amount": "125.5000000",
  "assetSymbol": "XLM",
  "walletId": "uuid",
  "destinationAccount": "G...",
  "memo": "optional memo",
  "metadata": { "note": "optional JSON object" }
}
```

- `type`: `DEPOSIT`, `WITHDRAWAL`, `TRANSFER`, `TRADE`, `YIELD_CLAIM`, `FEE`, `OTHER`.
- `amount`: positive decimal string, up to 10 fractional digits.
- `assetSymbol`: 1–12 alphanumeric characters, stored uppercase.
- `walletId`: optional verified wallet owned by the user.
- `sourceAccount`: optional valid Stellar public key that must belong to a verified wallet owned by
  the user. If supplied with `walletId`, it must match that wallet's address. When a wallet is
  selected, `sourceAccount` defaults to the wallet address and the wallet is linked.
- `destinationAccount`: optional valid Stellar public key.
- `memo`: optional, max 256 chars. `metadata`: optional JSON object.
- Status is always created as `PENDING`; extra fields such as `status`, `stellarTxHash`, or private
  keys are rejected (`400`). Unverified wallets return `400`; unknown/unowned wallets return `404`.

`GET /api/v1/transactions` — list the authenticated user's transactions (newest first).

`GET /api/v1/transactions/:id` — get one owned transaction (`404` if not owned/missing).

`PATCH /api/v1/transactions/:id` — update a `PENDING` owned transaction. Updatable fields: `type`,
`amount`, `assetSymbol`, `walletId`, `sourceAccount`, `destinationAccount`, `memo`, `metadata`;
`null` clears optional fields (`walletId: null` also clears `sourceAccount`, and `sourceAccount`
cannot be set while `walletId` is `null`). Non-pending transactions return `409`.

`DELETE /api/v1/transactions/:id` — delete a `PENDING` owned transaction (`200`); non-pending
transactions return `409`.

`POST /api/v1/transactions/:id/authorize` — explicit authorization after deterministic risk
evaluation (`200`)

```json
{ "confirm": true }
```

- `confirm` must be `true` (`400` otherwise).
- Only `PENDING` transactions can be authorized (`409` otherwise).
- Evaluates per-action and UTC daily transaction limits; denied evaluations return `422` with
  `details.reasons` and `details.decision`, store the denied risk decision, keep the transaction
  `PENDING`, and audit `transaction.risk_rejected`.
- Allowed evaluations transition atomically to `AUTHORIZED` with `authorizedAt` and stored
  `riskDecision`; audited as `transaction.authorized`.

`POST /api/v1/transactions/:id/submit` — attach a client-submitted Stellar transaction hash (`200`)

```json
{ "stellarTxHash": "<64 hexadecimal characters>" }
```

Only `AUTHORIZED` transactions can be submitted (`409` otherwise). Hashes already used by any
transaction/deposit/withdrawal return `409`. The backend does not build, sign, or submit Stellar
transactions; clients sign locally. Sets `status: "SUBMITTED"`, `submittedAt`, and audits
`transaction.submitted`. A BullMQ reconciliation job is enqueued automatically; enqueue failures
are logged and never fail the submission.

`POST /api/v1/transactions/:id/reconcile` — manually reconcile a submitted transaction against
Horizon (`200`)

Automatic asynchronous reconciliation usually runs first; this endpoint remains available as an
on-demand fallback. Only `SUBMITTED` transactions can be reconciled. Horizon lookup verifies
transaction success and a matching payment operation (exact amount, asset, and type-appropriate
source/destination: `DEPOSIT` requires matching destination; `WITHDRAWAL`/`TRANSFER` require
matching source and destination; `FEE` requires matching source; other types use provided
accounts).

- Hash not found yet: record stays `SUBMITTED`, `reconciledAt` updates.
- Unsuccessful transaction or no matching payment operation: `FAILED` with `failureReason`.
- Matching payment operation: `CONFIRMED` with `reconciledAt`.
- Horizon unavailable returns `503` without changing status.
- Outcomes are audited as `transaction.reconciled`; terminal outcomes enqueue one notification
  (dedupe key `reconciliation:transaction:{id}`).

`POST /api/v1/transactions/:id/cancel` — cancel a pending or authorized transaction (`200`); other
statuses return `409`. Audited as `transaction.cancelled`.

Transaction lifecycle mutations are recorded in `audit_logs`.

### Deposits

All deposit endpoints require a Bearer token and are scoped strictly to the authenticated user;
another user's deposit returns `404`. Deposit lifecycle:
`PENDING -> SUBMITTED -> CONFIRMED | FAILED`, with `CANCELLED` allowed from `PENDING`.

`POST /api/v1/deposits` — create a pending deposit intent (`201`)

```json
{
  "walletId": "uuid",
  "assetId": "uuid",
  "amount": "150.25",
  "vaultId": "uuid"
}
```

- `walletId`: verified wallet owned by the user (`400` unverified, `404` not owned/missing).
- `assetId`: active asset catalog entry on the configured Stellar network (`400` inactive/wrong
  network, `404` missing).
- `amount`: positive decimal string, up to 10 fractional digits.
- `vaultId`: optional owned vault (`404` otherwise).
- Deterministic deposit risk policy is evaluated before creation; denial returns `422` with
  `details.reasons` and records `deposit.risk_rejected` without creating a record.
- Created status is `PENDING`; audited as `deposit.created`.

`GET /api/v1/deposits` — list the authenticated user's deposits (newest first).

`GET /api/v1/deposits/:id` — get one owned deposit (`404` otherwise).

`POST /api/v1/deposits/:id/submit` — attach a client-submitted hash (`200`) using
`{ "stellarTxHash": "..." }`. Only `PENDING` deposits can be submitted (`409` otherwise); sets
`SUBMITTED`, `submittedAt`, validates hash format/uniqueness, audits `deposit.submitted`, and
enqueues automatic reconciliation.

`POST /api/v1/deposits/:id/reconcile` — manually reconcile a submitted deposit against Horizon
(`200`). Only `SUBMITTED` deposits can be reconciled (`409` otherwise). Confirmation requires a
successful transaction with an incoming payment to the owned wallet address for the deposit asset
and exact amount. Missing transaction stays `SUBMITTED`; unsuccessful transaction or non-matching
payment becomes `FAILED` with `failureReason`; matching payment becomes `CONFIRMED`. Audited as
`deposit.reconciled`; terminal outcomes enqueue one notification (dedupe key
`reconciliation:deposit:{id}`).

`POST /api/v1/deposits/:id/cancel` — cancel a `PENDING` deposit (`200`); other statuses return
`409`. Audited as `deposit.cancelled`.

### Withdrawals

All withdrawal endpoints require a Bearer token and are scoped strictly to the authenticated user;
another user's withdrawal returns `404`. Withdrawal lifecycle:
`PENDING -> AUTHORIZED -> SUBMITTED -> CONFIRMED | FAILED`, with `CANCELLED` allowed from `PENDING`
or `AUTHORIZED`.

`POST /api/v1/withdrawals` — create a pending withdrawal intent (`201`)

```json
{
  "walletId": "uuid",
  "assetId": "uuid",
  "amount": "75.5",
  "destinationAddress": "G...",
  "vaultId": "uuid"
}
```

- `walletId`: verified wallet owned by the user.
- `assetId`: active asset on the configured Stellar network.
- `amount`: positive decimal string, up to 10 fractional digits.
- `destinationAddress`: valid Stellar public key (`400` otherwise).
- `vaultId`: optional owned vault.
- Created status is `PENDING`; audited as `withdrawal.created`. No risk evaluation is performed until
  authorization.

`GET /api/v1/withdrawals` — list the authenticated user's withdrawals (newest first).

`GET /api/v1/withdrawals/:id` — get one owned withdrawal (`404` otherwise).

`POST /api/v1/withdrawals/:id/authorize` — explicit authorization after deterministic risk
evaluation (`200`) with `{ "confirm": true }`.

- `confirm` must be `true` (`400` otherwise); only `PENDING` withdrawals can be authorized (`409`
  otherwise).
- Evaluates per-action and UTC daily withdrawal limits; denied evaluations return `422` with
  `details.reasons` and `details.decision`, store the denied risk decision, keep the withdrawal
  `PENDING`, and audit `withdrawal.risk_rejected`.
- Allowed evaluations transition atomically to `AUTHORIZED` with `authorizedAt` and stored
  `riskDecision`; audited as `withdrawal.authorized`.

`POST /api/v1/withdrawals/:id/submit` — attach a client-submitted hash (`200`) using
`{ "stellarTxHash": "..." }`. Only `AUTHORIZED` withdrawals can be submitted (`409` otherwise);
sets `SUBMITTED`, `submittedAt`, validates hash format/uniqueness, audits
`withdrawal.submitted`, and enqueues automatic reconciliation.

`POST /api/v1/withdrawals/:id/reconcile` — manually reconcile a submitted withdrawal against
Horizon (`200`). Only `SUBMITTED` withdrawals can be reconciled (`409` otherwise). Confirmation
requires a successful transaction with an outbound payment from the owned wallet address to the
destination address for the withdrawal asset and exact amount. Missing transaction stays
`SUBMITTED`; unsuccessful transaction or non-matching payment becomes `FAILED` with
`failureReason`; matching payment becomes `CONFIRMED`. Audited as `withdrawal.reconciled`;
terminal outcomes enqueue one notification (dedupe key `reconciliation:withdrawal:{id}`).

`POST /api/v1/withdrawals/:id/cancel` — cancel a `PENDING` or `AUTHORIZED` withdrawal (`200`);
other statuses return `409`. Audited as `withdrawal.cancelled`.

### Risk limits

Deterministic risk limits are administered by `ADMIN` users only (`403` for other authenticated
users). Evaluation uses the minimum of environment ceilings (`RISK_MAX_*`) and all enabled
applicable database limits, so database limits can only tighten policy. Supported metrics:
`MAX_TRANSACTION_AMOUNT`, `MAX_DAILY_TRANSACTION_AMOUNT`, `MAX_WITHDRAWAL_AMOUNT`,
`MAX_DAILY_WITHDRAWAL_AMOUNT`, `MAX_DEPOSIT_AMOUNT`, `MAX_DAILY_DEPOSIT_AMOUNT`.

`GET /api/v1/risk/limits` — list risk limits.

`GET /api/v1/risk/limits/:id` — get one risk limit (`404` missing).

`POST /api/v1/risk/limits` — create a risk limit (`201`)

```json
{
  "scope": "USER",
  "scopeId": "user-uuid",
  "metric": "MAX_WITHDRAWAL_AMOUNT",
  "threshold": "2500",
  "enabled": true
}
```

- `scope`: `GLOBAL` or `USER`.
- `scopeId`: required valid existing user UUID for `USER`; must be omitted/forbidden for `GLOBAL`.
- `metric`: one of the supported metric names.
- `threshold`: positive decimal string, up to 10 fractional digits.
- `enabled`: boolean, default `true`.
- Duplicate `(scope, scopeId, metric)` returns `409`.

`PATCH /api/v1/risk/limits/:id` — partial update of `scope`, `scopeId`, `metric`, `threshold`, or
`enabled`; setting `scope: "GLOBAL"` clears `scopeId` (passing a non-null `scopeId` is rejected).

`DELETE /api/v1/risk/limits/:id` — delete a risk limit (`200`).

Risk-limit create/update/delete events are recorded in `audit_logs`.

### Vaults

All vault endpoints require a Bearer token and are scoped strictly to the authenticated user;
another user's vault returns `404`. Soroban contract mapping/deployment is not implemented yet.

`POST /api/v1/vaults` — create a vault (`201`)

```json
{
  "name": "Treasury Vault",
  "description": "Core allocation vault",
  "portfolioId": "uuid",
  "strategyId": "uuid"
}
```

- `name`: 1–100 characters (trimmed, non-empty).
- `description`: optional, max 500 characters.
- `portfolioId`: optional; must belong to the authenticated user (`404` otherwise).
- `strategyId`: optional; must reference an existing strategy (`404` otherwise).
- New vaults start with `status: "ACTIVE"`.

`GET /api/v1/vaults` — list the authenticated user's vaults (newest first).

`GET /api/v1/vaults/:id` — get one owned vault (`404` if not owned/missing).

`PATCH /api/v1/vaults/:id` — update `name`, `description`, `portfolioId`, `strategyId`, or `status`
(`ACTIVE`, `PAUSED`, `CLOSED`). `null` unlinks `portfolioId`/`strategyId` and clears `description`.
Portfolio references are ownership-checked and strategy references must exist.

`DELETE /api/v1/vaults/:id` — delete an owned vault and return the deleted record (`200`).

Vault create/update/delete events are recorded in `audit_logs`.

### Strategies

Strategy records form a global catalog. Reads require authentication; create, update, and delete
are restricted to `ADMIN` users (`403` otherwise). Deleting a strategy clears its reference on
linked vaults (`SetNull`).

`GET /api/v1/strategies` — list strategies, optionally filtered by `status`
(`DRAFT`, `ACTIVE`, `PAUSED`, `ARCHIVED`) and `category`.

`GET /api/v1/strategies/:id` — get one strategy (`404` missing).

`POST /api/v1/strategies` — create a strategy (`201`, admin only)

```json
{
  "name": "Stable Yield",
  "slug": "stable-yield",
  "description": "Low-volatility yield mandate",
  "category": "fixed-income",
  "status": "DRAFT"
}
```

- `name`: required, 1–100 characters (trimmed, non-empty).
- `slug`: optional lowercase letters/numbers/single hyphens, max 100 chars; generated from `name`
  when omitted.
- `description`: optional, max 1000 characters.
- `category`: optional, max 100 characters.
- `status`: optional `StrategyStatus`, default `DRAFT`.
- Duplicate slug returns `409`.

`PATCH /api/v1/strategies/:id` — partial update (admin only). `null` clears `description` or
`category`; `name`/`slug` cannot be null; duplicate slug returns `409`.

`DELETE /api/v1/strategies/:id` — delete a strategy (`200`, admin only).

Strategy create/update/delete events are recorded in `audit_logs`.

### Analytics

All analytics endpoints require a Bearer token and aggregate persisted lifecycle records for the
authenticated user only. Values are native asset units derived from `CONFIRMED` deposits minus
`CONFIRMED` withdrawals; no market prices, FX conversion, performance returns, or fiat valuations
are fabricated.

`GET /api/v1/analytics/overview` — authenticated user lifecycle overview

Returns:

- `scope`: `"USER"`.
- `lifecycle.deposits` / `lifecycle.withdrawals`: total count plus counts per `TransferStatus`.
- `lifecycle.transactions`: total count, counts per `TransactionStatus`, and counts per
  `TransactionType` (`PENDING`, `AUTHORIZED`, `SUBMITTED`, `CONFIRMED`, `FAILED`, `CANCELLED`,
  `DEPOSIT`, `WITHDRAWAL`, `TRANSFER`, `TRADE`, `YIELD_CLAIM`, `FEE`, `OTHER`; zero values included).
- `confirmedNetUnits`: per-asset `confirmedDeposits`, `confirmedWithdrawals`, and `netUnits`
  decimal strings with asset metadata (`assetId`, `symbol`, `name`, `assetType`, `network`,
  `decimals`). Deleted/uncataloged assets are grouped under `assetId: null`, `symbol: "UNKNOWN"`.
- `limitations`: explicit notes that transaction intents are summarized separately and no fiat
  valuation/pricing is applied.
- `generatedAt`: response timestamp.

`GET /api/v1/analytics/portfolios/:portfolioId` — analytics for one owned portfolio (`404` if not
owned/missing)

Returns:

- `portfolio`: owned portfolio metadata including `baseCurrency` (metadata only; no conversion).
- `vaults`: total vault count, counts per `VaultStatus`, and distinct linked strategy count.
- `lifecycle.deposits` / `lifecycle.withdrawals`: status counts for transfers linked to the
  portfolio’s vaults.
- `confirmedNetUnits`: per-asset confirmed deposit/withdrawal/net unit totals for vault-linked
  transfers only.
- `limitations`: explicit notes that transactions are not linked to vaults/portfolios and no price
  conversion is applied.
- `generatedAt`: response timestamp.

### Notifications

All notification endpoints require a Bearer token and are scoped strictly to the authenticated
user; another user's notification returns `404`. Delivery is in-app only: the backend persists the
notification and a BullMQ worker marks it delivered; no email/push/SMS provider is configured.

`GET /api/v1/notifications` — list the authenticated user's notifications (newest first).

`GET /api/v1/notifications/:id` — get one owned notification (`404` otherwise).

`POST /api/v1/notifications/:id/read` — mark a delivered notification as read (`200`).

- Only `SENT` notifications can transition to `READ`; `PENDING` returns `409` and repeated reads
  are idempotent.
- Audited as `notification.read`.

Reconciliation terminal outcomes create notifications with `type` `deposit.confirmed`,
`deposit.failed`, `transaction.confirmed`, `transaction.failed`, `withdrawal.confirmed`, or
`withdrawal.failed`. Each carries `metadata.resourceType`, `metadata.resourceId`,
`metadata.outcome`, optional `metadata.failureReason` and `metadata.stellarTxHash`, plus
delivery fields `status` (`PENDING -> SENT -> READ`, or `FAILED` after retry exhaustion),
`deliveryAttempts`, `deliveredAt`, and `lastDeliveryError`.

### Async reconciliation workers

Submitting a deposit, withdrawal, or transaction enqueues a deterministic BullMQ job
(`reconcile-{resourceType}-{resourceId}`). Workers retry pending Horizon lookups and transient
Horizon failures with exponential backoff (`RECONCILIATION_MAX_ATTEMPTS`,
`RECONCILIATION_BACKOFF_MS`), then update the resource atomically and enqueue notification
delivery (`NOTIFICATION_MAX_ATTEMPTS`, `NOTIFICATION_BACKOFF_MS`). Already-terminal or missing
resources are skipped idempotently, duplicate notifications are prevented by unique dedupe keys,
and exhausted reconciliation retries leave the record `SUBMITTED` for manual reconciliation.

### Compliance cases

All compliance case endpoints require a Bearer token. Regular users (`USER`) can create and read
only their own cases; `ADVISOR` and `ADMIN` reviewers can list/read all cases and are the only
roles allowed to review. Accessing another user's case as a non-reviewer returns `404`.

`POST /api/v1/compliance/cases` — open a case (`201`)

```json
{
  "checkType": "KYC",
  "entityType": "USER",
  "entityId": null,
  "details": { "jurisdiction": "US", "source": "self_service" }
}
```

- `checkType`: required, one of `KYC`, `KYB`, `SANCTIONS_SCREENING`, `TRANSACTION_REVIEW`,
  `MANUAL_REVIEW`.
- `entityType`: optional, defaults to `USER`; one of `USER`, `WALLET`, `TRANSACTION`, `DEPOSIT`,
  `WITHDRAWAL`, `VAULT`, `PORTFOLIO`.
- `entityId`: optional UUID; defaults to the authenticated user for `USER` and is required for
  other entity types. Referenced entities must belong to the authenticated user (`404` otherwise).
- `details`: optional non-sensitive JSON object; keys matching private-key/secret/seed/mnemonic/
  password/signed-XDR patterns are rejected, and serialized size is capped at 10,000 bytes.
- Cases always start with `status: "PENDING"` and `completedAt: null`; clients cannot set status.
- Audited as `compliance_case.created`.

`GET /api/v1/compliance/cases` — list visible cases, optionally filtered by `status`, `checkType`,
and `entityType`. Regular users see only their own cases; reviewers see all cases.

`GET /api/v1/compliance/cases/:id` — get one visible case (`404` if missing or not owned).

`POST /api/v1/compliance/cases/:id/review` — reviewer-only (`ADVISOR`/`ADMIN`, `403` otherwise)

```json
{
  "status": "MANUAL_REVIEW",
  "details": { "reviewStage": "manual_sanctions_review" }
}
```

- `status`: one of `MANUAL_REVIEW`, `PASSED`, `FAILED`.
- Allowed transitions: `PENDING -> MANUAL_REVIEW|PASSED|FAILED`; `MANUAL_REVIEW -> PASSED|FAILED`.
  `PASSED` and `FAILED` are final (`409` on disallowed transitions or concurrent status changes).
- Optional `details` are validated like creation details and shallow-merged into existing case
  details. `completedAt` is set for `PASSED`/`FAILED`.
- No external KYC/KYB or sanctions-screening provider is called; reviewer decisions are manually
  supplied and recorded.
- Audited as `compliance_case.reviewed` with `fromStatus`, `toStatus`, and case owner metadata.

### Audit logs

Audit-log endpoints require the `ADMIN` role (`403` for `USER`/`ADVISOR`). All filters are optional
and combinable:

- `userId` (UUID), `action`, `entityType`, `entityId`, `requestId`.
- `from`, `to` — ISO date-time bounds on `createdAt` (inclusive; `from` must be `<=` `to`).

`GET /api/v1/audit-logs` — paginated audit-log query (`200`)

Query parameters: filters above plus `page` (default `1`) and `pageSize` (default `50`, max `200`).

Response `data`:

```json
{
  "items": [],
  "pagination": { "page": 1, "pageSize": 50, "total": 0, "totalPages": 0 }
}
```

`GET /api/v1/audit-logs/:id` — get one audit-log entry (`404` if missing).

`GET /api/v1/audit-logs/export` — CSV export using the same filters (`200`)

- Returns `Content-Type: text/csv; charset=utf-8` and
  `Content-Disposition: attachment; filename="audit-logs-<UTC timestamp>.csv"` directly (not wrapped
  in the JSON success envelope).
- Columns: `id,createdAt,userId,action,entityType,entityId,requestId,ipAddress,userAgent,metadata`.
- CSV values are escaped and cells beginning with spreadsheet formula characters are prefixed with
  `'`.
- Exports are capped at 5,000 matching rows; larger selections return `400` and require narrower
  filters.
- Successful exports record an `audit_log.exported` audit event with the applied filters and row
  count.

## Planned endpoints (not implemented yet)

AI endpoints are not exposed yet; the AI module exists as a clearly marked boundary. No external
KYC/KYB or sanctions-screening provider is integrated; compliance cases are manually reviewed.
The backend still does not build, sign, or submit Stellar transactions, index Stellar
accounts/history in the background, or interact with Soroban contracts yet. Notifications are
in-app only; external delivery channels are not implemented. Analytics does not include market
pricing, FX conversion, time-weighted returns, or benchmark comparisons.
