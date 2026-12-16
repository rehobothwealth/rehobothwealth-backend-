# RehobothWealth Backend

Production-oriented modular NestJS backend foundation for **RehobothWealth**, an AI-powered
decentralized wealth management platform built around Stellar and Soroban.

> **Phase 7 status:** foundation, core transaction workflows, background processing, strategy
> catalog management, lifecycle analytics, compliance case management, and admin audit-log
> querying/export complete. Phase 7 adds a role-enforced compliance case workflow (owner-scoped
> creation/reads, reviewer status transitions, sensitive-detail rejection) and admin-only
> paginated audit-log querying/filtering/fetching plus CSV export with spreadsheet-formula
> neutralization. Phase 6 added admin-managed strategy catalog CRUD with unique slugs/filters/audit
> events and user-scoped analytics that aggregate persisted deposits, withdrawals, and transaction
> intents into lifecycle counts and native-asset confirmed net units without fabricated pricing or
> FX conversion. Phase 5 added BullMQ Horizon reconciliation workers with deterministic job IDs,
> exponential retry backoff, transient-failure retries and status-guarded idempotency, plus
> persistent in-app notification creation, delivery workers with attempt/error tracking, and user
> notification inbox/read endpoints. Earlier phases delivered auth (email/password and SEP-53
> wallet login), wallet verification, asset/portfolio/transaction/vault CRUD, deposit/withdrawal
> workflows, deterministic risk policy, explicit authorization, lifecycle transitions, Horizon
> payment verification, infrastructure, Swagger, Docker Compose, CI and tests. Remaining modules
> (AI, external compliance/KYC/sanctions providers), external notification channels, market
> pricing/FX, full account/payment indexing, transaction building/signing/submission, and Soroban
> integration are clearly marked foundations and are intentionally not faked. See
> [Implemented vs. not implemented](#implemented-vs-not-implemented).

## Tech stack

- **Runtime:** Node.js 20+ (developed on Node 24), TypeScript 5
- **Framework:** NestJS 11
- **Database:** PostgreSQL 16 + Prisma 6
- **Cache / Queue:** Redis 7, ioredis, BullMQ (`@nestjs/bullmq`)
- **Validation:** class-validator DTOs + Joi environment validation
- **Logging:** Winston via nest-winston (JSON in production)
- **Docs:** Swagger/OpenAPI at `/api/docs`
- **Testing:** Jest + Supertest
- **Tooling:** ESLint 9 flat config, Prettier, Docker, GitHub Actions

## Features implemented (through Phase 7)

- Modular NestJS application with `/api/v1` prefix
- Global config module with Joi validation (fails fast on invalid env)
- Structured logging with request IDs and HTTP request metadata
- Centralized exception filter + uniform success/error envelopes
- Health endpoint checking app, PostgreSQL and Redis (`GET /api/v1/health`)
- Email/password authentication (`POST /api/v1/auth/register`, `POST /api/v1/auth/login`) with
  bcrypt hashing and JWT bearer tokens; global `JwtAuthGuard` with `@Public()` and global
  `RolesGuard` with `@Roles()` for admin-only routes
- Wallet-based authentication (`POST /api/v1/auth/wallet/challenge`, `POST /api/v1/auth/wallet/login`):
  single-use expiring SEP-53 challenges; first successful login creates a wallet-only account and
  verified wallet; existing wallets log into their linked user (marking the wallet verified if
  needed)
- Authenticated profile endpoint (`GET /api/v1/users/me`)
- Wallet registration and ownership verification (`/api/v1/wallets`): register a Stellar public
  key as unverified, request a single-use expiring challenge, sign it locally with SEP-53, and
  verify the signature server-side using `@stellar/stellar-sdk`; ownership-scoped listing/reads
- Asset catalog CRUD (`/api/v1/assets`): authenticated reads with filters; `ADMIN`-only create,
  update, and delete with Stellar issuer/asset-type validation and uniqueness checks
- Portfolio CRUD (`/api/v1/portfolios`): create, list, read, update, delete scoped strictly to the
  authenticated user, with per-user name uniqueness and ownership isolation
- Transaction intent CRUD and lifecycle (`/api/v1/transactions`): strictly user-owned; validated
  amounts/assets, verified owned wallet/source-account checks, pending-only updates/deletes;
  lifecycle endpoints for explicit authorization (deterministic risk check), client hash
  submission, Horizon reconciliation, and cancellation
- Deposit workflow (`/api/v1/deposits`): verified owned wallet, active configured-network asset,
  optional owned vault, deterministic risk evaluation at creation, submit hash, Horizon
  reconciliation against an incoming payment to the owned wallet, cancel
- Withdrawal workflow (`/api/v1/withdrawals`): verified owned wallet, active configured-network
  asset, valid Stellar destination, optional owned vault, explicit `confirm: true` authorization
  after deterministic risk evaluation, submit hash, Horizon reconciliation against an outbound
  payment from the owned wallet to the destination, cancel
- Deterministic risk policy (`RiskEngineService` + admin `/api/v1/risk/limits` CRUD): per-action
  and UTC daily limits for transactions, withdrawals, and deposits; environment ceilings can only
  be tightened by enabled `GLOBAL`/`USER` database limits; per-user advisory locking prevents
  concurrent daily-limit bypass; denied evaluations return `422` and store audit/risk decisions
- Horizon transaction/payment lookup with deterministic payment matching (direction, asset
  code/issuer, exact decimal amount); `CONFIRMED` requires a successful matching payment, mismatches
  become `FAILED`, missing transactions stay `SUBMITTED`, Horizon outages return `503`
- Asynchronous reconciliation workers (`reconciliation` BullMQ queue): submitting a transaction,
  deposit, or withdrawal enqueues a deterministic job ID; Horizon `404` pending results and
  transient Horizon failures are retried with exponential backoff; status-guarded updates and
  terminal-state skips make duplicate/concurrent jobs idempotent; manual reconcile endpoints remain
  available as a fallback
- In-app notification delivery (`notifications` BullMQ queue): confirmed/failed reconciliation
  outcomes create deduplicated notifications (`dedupeKey`), a worker delivers them with retry and
  `deliveryAttempts`/`lastDeliveryError` tracking, and users can list/read notifications and mark
  delivered notifications read; no external email/push provider is called
- Vault CRUD (`/api/v1/vaults`): strictly user-owned, optional owned portfolio and existing
  strategy links, status management, ownership and reference validation
- Strategy catalog CRUD (`/api/v1/strategies`): authenticated catalog reads with status/category
  filters; `ADMIN`-only create/update/delete with unique slug generation/validation, nullable
  description/category handling, and audit events; deleting a strategy clears linked vault
  references
- Portfolio and lifecycle analytics (`/api/v1/analytics/overview`,
  `/api/v1/analytics/portfolios/:portfolioId`): authenticated, user-scoped aggregates from persisted
  deposits/withdrawals/transactions; owned-portfolio summaries scoped to vault-linked transfers;
  lifecycle status/type counts and confirmed net asset units (`CONFIRMED` deposits minus
  `CONFIRMED` withdrawals) with explicit no-price/no-FX limitation notes
- Compliance case workflow (`/api/v1/compliance/cases`): authenticated users open PENDING cases
  for themselves/owned entities; regular users see only their own cases (`404` for other users);
  `ADVISOR`/`ADMIN` reviewers list/read all cases and transition `PENDING -> MANUAL_REVIEW ->
  PASSED/FAILED`; final states are immutable; details reject sensitive fields and are size-capped;
  no external KYC/sanctions provider is called
- Admin audit-log API (`/api/v1/audit-logs`): `ADMIN`-only paginated querying and single-entry
  reads with filters for `userId`, `action`, `entityType`, `entityId`, `requestId`, and
  `createdAt` from/to; CSV export with the same filters, formula-injection neutralization, a 5000-row
  cap, and `audit_log.exported` audit events
- Audit logging of auth, wallet, asset, strategy, portfolio, transaction lifecycle, vault, deposit,
  withdrawal, risk-limit, notification-read, compliance-case, and audit-export events to `audit_logs`
- Prisma schema for users (including wallet-only accounts), wallets, wallet verification and
  wallet-auth challenges, portfolios, assets, strategies, vaults, transactions, deposits,
  withdrawals, notifications, compliance checks, audit logs, risk limits; never stores private keys
  or seed phrases
- Safe seed script for reference data and optional admin bootstrap
- Redis client + BullMQ root configuration with registered `reconciliation` and `notifications` queues and workers
- Swagger/OpenAPI documentation
- Dockerfile (development + production targets) and Docker Compose dev stack
- Unit tests and end-to-end tests
- GitHub Actions CI (lint, format, typecheck, build), tests (Postgres + Redis services) and security
  (npm audit + CodeQL)

## Getting started

### Prerequisites

- Node.js >= 20 and npm
- Docker (recommended for PostgreSQL and Redis)
- Or local PostgreSQL 16 and Redis 7

### 1. Install and configure

```bash
git clone https://github.com/rehobothwealth/rehobothwealth-backend-.git
cd rehobothwealth-backend-
cp .env.example .env
npm install
npm run prisma:generate
```

Edit `.env` as needed. All variables are validated at startup; required ones are `DATABASE_URL`,
`JWT_SECRET` (min 32 chars), `STELLAR_HORIZON_URL`, and `STELLAR_NETWORK_PASSPHRASE`.

### 2. Start dependencies (Docker)

```bash
docker compose up -d postgres redis
```

### 3. Run migrations and seed

```bash
npm run prisma:migrate:deploy   # apply committed migrations
npm run prisma:seed             # optional safe reference seed
```

### 4. Run the API

```bash
npm run start:dev
```

- API: `http://localhost:3000/api/v1`
- Health: `http://localhost:3000/api/v1/health`
- Swagger UI: `http://localhost:3000/api/docs`
- OpenAPI JSON: `http://localhost:3000/api/docs-json`

## Environment configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `development`, `test`, `production` |
| `PORT` | no | `3000` | HTTP port |
| `APP_NAME` | no | `RehobothWealth API` | Service display name |
| `LOG_LEVEL` | no | `info` | Winston log level |
| `CORS_ORIGINS` | no | empty | Comma-separated allowed origins |
| `SWAGGER_ENABLED` | no | `true` | Serve Swagger UI/JSON |
| `DATABASE_URL` | **yes** | — | PostgreSQL connection string |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | compose | example values | Used by Docker Compose |
| `REDIS_HOST` | no | `localhost` | Redis host |
| `REDIS_PORT` | no | `6379` | Redis port |
| `REDIS_PASSWORD` | no | empty | Redis password |
| `REDIS_DB` | no | `0` | Redis database index |
| `JWT_SECRET` | **yes** | — | Min 32 characters; replace in real environments |
| `JWT_EXPIRES_IN` | no | `1h` | JWT expiry (e.g. `1h`, `15m`) |
| `WALLET_CHALLENGE_TTL_SECONDS` | no | `300` | Wallet verification and wallet-login challenge lifetime (60–3600s) |
| `STELLAR_NETWORK` | no | `testnet` | `testnet`, `mainnet`, `futurenet` |
| `STELLAR_HORIZON_URL` | **yes** | — | Horizon URL |
| `STELLAR_NETWORK_PASSPHRASE` | **yes** | — | Stellar network passphrase |
| `STELLAR_SOROBAN_RPC_URL` | no | empty | Soroban RPC URL (not yet called) |
| `RISK_MAX_TRANSACTION_AMOUNT` | no | `100000` | Per-action transaction ceiling (positive decimal) |
| `RISK_MAX_DAILY_TRANSACTION_AMOUNT` | no | `250000` | UTC daily transaction volume ceiling |
| `RISK_MAX_WITHDRAWAL_AMOUNT` | no | `50000` | Per-action withdrawal ceiling |
| `RISK_MAX_DAILY_WITHDRAWAL_AMOUNT` | no | `100000` | UTC daily withdrawal volume ceiling |
| `RISK_MAX_DEPOSIT_AMOUNT` | no | `1000000` | Per-action deposit ceiling |
| `RISK_MAX_DAILY_DEPOSIT_AMOUNT` | no | `5000000` | UTC daily deposit volume ceiling |
| `RECONCILIATION_MAX_ATTEMPTS` | no | `5` | Automatic reconciliation worker attempts per submitted record (1–20) |
| `RECONCILIATION_BACKOFF_MS` | no | `5000` | Base exponential retry delay for reconciliation jobs |
| `NOTIFICATION_MAX_ATTEMPTS` | no | `3` | Notification delivery worker attempts (1–10) |
| `NOTIFICATION_BACKOFF_MS` | no | `1000` | Base exponential retry delay for notification delivery jobs |
| `AI_ENABLED` | no | `false` | AI layer disabled by default |
| `AI_PROVIDER` | no | `none` | `none`, `openai`, `anthropic` |
| `AI_API_KEY` / `AI_MODEL` / `AI_BASE_URL` | no | empty | Reserved; provider calls not implemented |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | no | unset | Optional dev admin bootstrap (password min 12 chars) |

Never commit `.env`. Use safe example values only; see `.env.example`.

## Database

```bash
# after changing prisma/schema.prisma during development
npm run prisma:migrate:dev -- --name add_feature
npm run prisma:generate

# apply committed migrations
npm run prisma:migrate:deploy

# seed reference data
npm run prisma:seed
```

The database never stores private wallet keys or seed phrases. See [docs/DATABASE.md](docs/DATABASE.md).

## Testing and quality

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test        # unit tests (no external services required)
npm run test:e2e    # requires PostgreSQL + Redis with migrations applied
npm run build

# optional in CI; check production dependencies
npm audit --omit=dev --audit-level=high
```

End-to-end tests start the full Nest application against the configured PostgreSQL and Redis and
cover health, OpenAPI JSON, registration/login/profile, auth rejection, validation errors, wallet
registration + SEP-53 challenge/verification + ownership isolation, wallet-based authentication
(new wallet-only account, linked-wallet verification, suspended/expired/superseded/invalid
challenges), admin asset CRUD (including role enforcement), portfolio CRUD with cross-user
ownership rejection, transaction CRUD with verified-wallet/source-account and pending-only rules,
vault CRUD with portfolio ownership and strategy validation, deposit and withdrawal creation,
explicit authorization and lifecycle transitions, deterministic risk-policy enforcement and
admin risk-limit CRUD, hash reuse conflicts, Horizon reconciliation outcomes (pending, confirmed,
failed, unavailable), asynchronous worker retries (pending Horizon and transient outages),
idempotent terminal-state reconciliation, deduplicated notification creation/delivery, notification
ownership/read endpoints, strategy catalog admin-role enforcement and CRUD validation, user-scoped
portfolio/lifecycle analytics aggregation and ownership isolation, compliance case ownership and
reviewer-role enforcement plus sensitive-detail rejection and guarded transitions, admin-only
audit-log querying/filtering/pagination/export plus CSV formula neutralization and export audit
records, audit records, and cleanup of created test data.

### Running tests locally with Docker services

```bash
docker compose up -d postgres redis
npm run prisma:migrate:deploy
npm run test
npm run test:e2e
```

## Docker development stack

```bash
cp .env.example .env
docker compose up --build
```

What happens:

- PostgreSQL 16 and Redis 7 start with health checks and named volumes.
- The API dev container installs dependencies, regenerates the Prisma client, runs
  `prisma migrate deploy`, and starts `nest start --watch` with source mounted.
- Compose overrides `DATABASE_URL` to use host `postgres` and `REDIS_HOST=redis`.
- API health check calls `http://localhost:3000/api/v1/health`.

Stop with `docker compose down` (add `-v` to remove volumes).

## API overview

- `GET /api/v1/health` — public; reports app, database, redis status (`200`/`503`)
- `POST /api/v1/auth/register` — public; email/password registration
- `POST /api/v1/auth/login` — public; returns Bearer access token
- `POST /api/v1/auth/wallet/challenge` — public; create a single-use SEP-53 login challenge
- `POST /api/v1/auth/wallet/login` — public; verify SEP-53 signature, log in or provision a
  wallet-only account, return Bearer token
- `GET /api/v1/users/me` — authenticated; returns current public profile
- `POST /api/v1/wallets` — authenticated; register an unverified Stellar public key
- `GET /api/v1/wallets`, `GET /api/v1/wallets/:id` — authenticated; owner-scoped reads
- `POST /api/v1/wallets/:id/challenge` — authenticated; create a single-use SEP-53 challenge
- `POST /api/v1/wallets/:id/verify` — authenticated; verify the SEP-53 signature and mark verified
- `GET /api/v1/assets`, `GET /api/v1/assets/:id` — authenticated catalog reads
- `POST /api/v1/assets`, `PATCH /api/v1/assets/:id`, `DELETE /api/v1/assets/:id` — `ADMIN` only
- `POST/GET/PATCH/DELETE /api/v1/portfolios` — authenticated; strictly user-owned portfolios
- `POST/GET/PATCH/DELETE /api/v1/transactions` — authenticated; strictly user-owned transaction
  intents (updates/deletes pending-only)
- `POST /api/v1/transactions/:id/authorize|submit|reconcile|cancel` — authenticated lifecycle
  actions (risk-checked authorization, client hash submission + automatic reconciliation enqueue,
  Horizon reconciliation, cancellation)
- `POST/GET /api/v1/deposits`, `GET /api/v1/deposits/:id` — authenticated; risk-checked pending
  deposits and owner-scoped reads
- `POST /api/v1/deposits/:id/submit|reconcile|cancel` — authenticated deposit lifecycle actions
- `POST/GET /api/v1/withdrawals`, `GET /api/v1/withdrawals/:id` — authenticated; pending
  withdrawals and owner-scoped reads
- `POST /api/v1/withdrawals/:id/authorize|submit|reconcile|cancel` — authenticated withdrawal
  lifecycle actions
- `GET/POST /api/v1/risk/limits`, `GET/PATCH/DELETE /api/v1/risk/limits/:id` — `ADMIN` only;
  deterministic risk-limit management
- `GET /api/v1/notifications`, `GET /api/v1/notifications/:id`, `POST /api/v1/notifications/:id/read`
  — authenticated; owner-scoped in-app notification inbox and read state
- `POST/GET/PATCH/DELETE /api/v1/vaults` — authenticated; strictly user-owned vaults
- `GET /api/v1/strategies`, `GET /api/v1/strategies/:id` — authenticated global strategy catalog
  reads; `POST/PATCH/DELETE /api/v1/strategies` — `ADMIN` only
- `GET /api/v1/analytics/overview` — authenticated user lifecycle overview and confirmed net asset
  units; `GET /api/v1/analytics/portfolios/:portfolioId` — analytics for one owned portfolio
  (vault-linked deposits/withdrawals; no price conversion)
- `POST/GET /api/v1/compliance/cases`, `GET /api/v1/compliance/cases/:id` — authenticated;
  owner-scoped case creation/reads (reviewers see all)
- `POST /api/v1/compliance/cases/:id/review` — `ADVISOR`/`ADMIN` only; guarded status transitions
- `GET /api/v1/audit-logs`, `GET /api/v1/audit-logs/:id`, `GET /api/v1/audit-logs/export` —
  `ADMIN` only; filtered pagination, single-entry lookup, and CSV export

See [docs/API.md](docs/API.md) and Swagger at `/api/docs`.

## Implemented vs. not implemented

**Implemented and tested**

- App bootstrap, config validation, structured logging, error handling, request IDs
- PostgreSQL/Prisma connectivity, migrations (including wallet challenges, wallet-only accounts,
  transaction/deposit/withdrawal lifecycle fields, notification delivery metadata, and audit-log
  query indexes), seed
- Redis connectivity (health check), BullMQ queues/workers for reconciliation and notification delivery
- Health endpoint, Swagger docs
- Auth register/login with JWT, global auth guard, `RolesGuard`, `/users/me`, audit events
- Wallet-based authentication with SEP-53 challenges, wallet-only account provisioning, linked
  wallet verification, audit events
- Wallet registration, owner-scoped reads, single-use SEP-53 challenge creation/verification
  (Ed25519 signature checked server-side; invalid/expired/tampered signatures rejected), audit events
- Asset catalog CRUD with admin role enforcement, type/issuer validation, uniqueness, audit events
- Portfolio CRUD with owner-only access, per-user unique names, audit events
- Transaction intent CRUD and lifecycle with strict ownership, verified-wallet/source-account
  rules, pending-only updates/deletes, explicit authorization, hash submission, Horizon
  reconciliation, cancellation, audit events
- Deposit and withdrawal workflows with risk evaluation/authorization, submit/reconcile/cancel
  lifecycle, guarded status transitions, hash uniqueness, Horizon payment matching, audit events
- Deterministic risk engine and admin risk-limit CRUD: env ceilings tightened by `GLOBAL`/`USER`
  limits, per-action and UTC daily totals, advisory-locked evaluation, `422` denials with persisted
  risk decisions, audit events
- Horizon transaction/payment lookup with exact amount, asset, and direction matching; `CONFIRMED`
  only after successful matching payment; `FAILED` outcome reasons; `503` on Horizon outage
- Async reconciliation workers with deterministic job IDs, exponential retry/backoff for pending or
  unavailable Horizon, idempotent terminal skips, audit outcomes, and automatic enqueue on submit
- In-app notifications created idempotently for reconciliation outcomes, delivered by a BullMQ
  worker with retry/attempt/error tracking, owner-scoped list/read endpoints, audit on read
- Vault CRUD with strict ownership, portfolio ownership and strategy existence checks, audit events
- Strategy catalog CRUD with admin role enforcement, slug generation/uniqueness, validation, list
  filters, audit events, and safe strategy-reference clearing on delete
- User-scoped lifecycle analytics for overview and owned portfolios derived from persisted
  lifecycle data, with native-asset confirmed net units and explicit limitation notes
- Compliance case workflow with owner-scoped reads, advisor/admin review transitions, final-state
  immutability, owned-entity validation, sensitive-detail rejection, and audit events
- Admin-only audit-log paginated querying/filtering/single reads and filtered CSV export with
  spreadsheet-formula neutralization, row cap, and export audit events
- Docker Compose dev startup, lint/format/typecheck/tests/build in CI

**Foundation stubs / not implemented (clearly marked in code with TODOs or 501 errors)**

- Compliance — case workflow is implemented, but no external KYC/KYB vendor or sanctions-screening
  provider is integrated; reviewers make manual decisions and case `details` are caller/reviewer
  supplied rather than third-party screening results
- Notifications — persistent in-app inbox delivery only; no external email/SMS/push provider or
  outbound webhook delivery is implemented
- AI — config and provider interface only; provider calls, agents, tools, memory not implemented;
  no AI path can trigger financial actions
- Stellar/Soroban — network config, Ed25519 address validation (`StrKey`), SEP-53 verification,
  Horizon transaction/payment lookup, reconciliation matching, and async reconciliation workers are
  implemented; the backend never builds, signs, or submits transactions; full account/balance/
  payment-history indexing and Soroban contract calls are not implemented
- Reconciliation inspects up to 200 operations per transaction and inspects submitted records only
  when enqueued; retries that exhaust attempts leave records `SUBMITTED` for manual reconcile
- Analytics has no trusted market-price/FX source, time-weighted returns, benchmark comparison, or
  stored historical snapshots; portfolio analytics only includes deposits/withdrawals linked to
  portfolio vaults and transactions are reported only in the user overview
- Strategy records are reference catalog data; risk-parameter versioning, strategy allocation
  logic, and risk-engine/AI consumption are not implemented
- Deposit/withdrawal update/delete endpoints and vault contract deployment do not exist
- Wallet-only accounts have `email: null` and cannot use email/password login; they authenticate
  through wallet signatures
- Optional admin seed does not hardcode credentials

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Summary:

```bash
docker build --target production -t rehobothwealth-backend:latest .
docker run --env-file .env.production -p 3000:3000 rehobothwealth-backend:latest
```

Run `prisma migrate deploy` as a release step. Production image runs as non-root `node`.

## Project structure

```
src/
├── main.ts / setup-app.ts / app.module.ts
├── config/                # config namespaces + Joi validation
├── common/                # decorators, filters, guards, interceptors, middleware, interfaces
├── infrastructure/        # database (Prisma), redis, queue (BullMQ), logging (Winston)
├── modules/               # auth, users, audit, health, wallets, portfolios, assets,
│                          # transactions, vaults, deposits, withdrawals, strategies,
│                          # notifications, analytics, compliance
├── blockchain/stellar/    # Stellar integration foundation
├── ai/                    # AI provider boundary
└── risk/                  # deterministic risk engine boundary
prisma/                    # schema, migrations, seed
test/                      # e2e tests and jest-e2e config
docs/                      # architecture, API, DB, security, deployment, Stellar, AI, contributing
.github/workflows/         # CI, tests, security
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/API.md](docs/API.md)
- [docs/DATABASE.md](docs/DATABASE.md)
- [docs/STELLAR-INTEGRATION.md](docs/STELLAR-INTEGRATION.md)
- [docs/AI-AGENT.md](docs/AI-AGENT.md)
- [docs/SECURITY.md](docs/SECURITY.md)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)

## License

MIT — see [LICENSE](LICENSE).
