# Database

PostgreSQL is accessed through Prisma (`prisma/schema.prisma`).

## Security rules

- Never store wallet private keys, seed phrases, or signing material in the database.
- Wallet addresses are public keys only. Ownership is `verified = false` until proven through a
  valid SEP-53 signature over a single-use challenge.
- Wallet-only accounts created through wallet authentication have `email = null` and
  `passwordHash = null`; wallet-login challenges are standalone rows keyed by address and never
  contain signing material.
- Deposit, withdrawal and transaction lifecycle fields store only public hashes, statuses,
  failure reasons and risk decisions; never signed transaction XDR or signing material.
- Secrets belong in environment variables / a secret manager, never in migrations or seed files.

## Models

| Model | Purpose |
| --- | --- |
| `User` | Account identity, role (`USER`, `ADVISOR`, `ADMIN`), status, optional email/password hash for wallet-only accounts |
| `Wallet` | Stellar public address linked to a user; verification flag and timestamp |
| `WalletVerificationChallenge` | Single-use, expiring nonce/message challenges for SEP-53 wallet verification |
| `WalletAuthChallenge` | Single-use, expiring nonce/message challenges for wallet-based login (bound to address, no user FK) |
| `Portfolio` | User-owned portfolio metadata and base currency; unique name per user |
| `Asset` | Global asset catalog (native, Stellar credit, stablecoin, tokenized RWA, other) |
| `Strategy` | Global strategy catalog record (`name`, unique `slug`, description, category, status); admin-managed CRUD |
| `Vault` | User vault, optionally linked to owned portfolio and existing strategy |
| `Transaction` | User-owned transaction intent records with lifecycle (`PENDING`, `AUTHORIZED`, `SUBMITTED`, `CONFIRMED`, `FAILED`, `CANCELLED`), server-controlled timestamps/failure/risk decision and optional client-submitted Stellar tx hash |
| `Deposit` / `Withdrawal` | Transfer lifecycle records (`PENDING`, `AUTHORIZED`, `SUBMITTED`, `CONFIRMED`, `FAILED`, `CANCELLED`), asset/amount/accounts, risk decision, timestamps, failure reason, Stellar tx hash |
| `Notification` | User in-app notifications with delivery lifecycle (`PENDING`, `SENT`, `READ`, `FAILED`), unique `dedupeKey`, delivery attempts/timestamps/error and metadata |
| `ComplianceCheck` | User-owned compliance case records (`PENDING`, `MANUAL_REVIEW`, `PASSED`, `FAILED`), entity reference, check type, non-sensitive JSON details, completion timestamp |
| `AuditLog` | Append-oriented security/audit events (auth, wallet, asset, portfolio, transaction, vault, deposit, withdrawal, notification, risk-limit, compliance-case, audit-export events); indexed for admin filtering/export |
| `RiskLimit` | Deterministic risk thresholds scoped by `GLOBAL` or `USER` and metric string; stored threshold is a positive decimal |

`WalletVerificationChallenge` stores only the nonce, challenge message, expiry, optional `usedAt`
timestamp, and relations to the wallet and user. Challenges cascade-delete with their wallet/user.
`WalletAuthChallenge` stores address, nonce, message, expiry and optional `usedAt`; used/superseded
challenges are retained for audit/replay protection. No signing material or private keys are stored.

Transaction, deposit and withdrawal lifecycle fields include `stellarTxHash` (unique), `riskDecision`
(JSON), `authorizedAt` (transactions/withdrawals), `submittedAt`, `reconciledAt`, and
`failureReason`. Risk limits are validated in application code (`scope` is `GLOBAL` or `USER`,
`metric` is a known risk metric). Effective limits are the minimum of environment ceilings and
enabled database limits, so database rows can only tighten policy.

`Notification` records store `type`, `title`, `body`, `metadata` (JSON), `status`, `readAt`,
`dedupeKey` (unique, nullable for future non-reconciliation notifications), `deliveryAttempts`,
`deliveredAt`, and `lastDeliveryError`. Status is indexed for worker queries. Dedupe keys for
reconciliation notifications follow `reconciliation:{resourceType}:{resourceId}`, preventing
duplicate notifications under retries or concurrent reconciliation.

Portfolio analytics are computed on demand from persisted `Deposit`, `Withdrawal`, `Transaction`,
`Vault`, `Portfolio`, and `Asset` rows; no derived analytics tables or price tables are stored yet.
`Vault.strategyId` references `Strategy` with `onDelete: SetNull`, so deleting a catalog strategy
does not delete vaults.

`ComplianceCheck` rows are created as `PENDING` by an authenticated user for themselves or another
owned entity (`entityId` defaults to the user for `USER` cases). Advisors/admins transition cases
through guarded status updates; `PASSED` and `FAILED` are final and set `completedAt`. `details`
stores only caller/reviewer-supplied non-sensitive JSON (sensitive key names are rejected and
payloads are size-capped); no external KYC or sanctions screening results are stored.

`AuditLog` rows remain append-oriented and contain request metadata (`ipAddress`, `userAgent`,
`requestId`). Additional indexes on `createdAt`, `(entityType, entityId)`, and `requestId` support
admin filtering and CSV export alongside existing `(userId, createdAt)` and `action` indexes.

## Migrations

Current migrations:

- `20261215225432_init` — initial schema
- `20261215231431_wallet_verification_challenges` — adds wallet verification challenges
- `20261215233002_wallet_auth_transactions_vaults` — nullable user email/password for wallet-only
  accounts and wallet authentication challenges
- `20261215234206_transaction_lifecycle_reconciliation` — adds the `AUTHORIZED` lifecycle status,
  authorization/submission/reconciliation timestamps, failure reasons and stored risk decisions
- `20261216000000_async_reconciliation_notifications` — adds notification `dedupe_key` (unique),
  `delivery_attempts`, `delivered_at`, `last_delivery_error` and a `status` index
- `20261216010000_audit_log_query_indexes` — adds audit-log indexes on `created_at`,
  `(entity_type, entity_id)`, and `request_id` for admin querying/export

Generate client after schema changes:

```bash
npm run prisma:generate
```

Create/apply a migration in development (requires PostgreSQL running):

```bash
npm run prisma:migrate:dev -- --name <migration_name>
```

Apply committed migrations in test/production:

```bash
npm run prisma:migrate:deploy
```

Seed reference data (safe development defaults; no hardcoded credentials):

```bash
npm run prisma:seed
```

The seed creates the native XLM asset record, placeholder `DRAFT` strategies, and optionally an
admin user only when `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (min 12 chars) are provided.
