# Architecture

RehobothWealth is a modular NestJS backend for an AI-powered decentralized wealth management
platform built around Stellar and Soroban. Phase 1 established the platform foundations; Phase 2
added wallet ownership verification and the first user-facing domain CRUD modules (wallet
registration/SEP-53 verification, asset catalog, and portfolios); Phase 3 added wallet-based
authentication, pending transaction intents, and vaults; Phase 4 added deterministic risk-policy
validation, explicit authorization, deposit and withdrawal workflows, a server-controlled
transaction lifecycle, Horizon payment reconciliation, and admin risk-limit management. Phase 5
adds asynchronous BullMQ Horizon reconciliation workers with deterministic retries/idempotency and
in-app notification delivery/list/read endpoints with deduplication. Phase 6 adds admin-managed
strategy catalog CRUD and user-scoped lifecycle analytics aggregating persisted deposits,
withdrawals, and transaction intents in native asset units without price conversion. Phase 7 adds a
role-enforced compliance case workflow (owner/reviewer scoping and guarded status transitions) and
admin-only audit-log querying, filtering, single-entry reads, and CSV export. Remaining verticals
stay wired as clearly marked foundations.

## Layers

```
src/
├── main.ts                 # Bootstrap: logger, app setup, shutdown hooks, listen
├── setup-app.ts            # Global prefix, middleware, CORS, validation pipe, Swagger
├── app.module.ts           # Root module wiring + global guard/interceptors/filter
├── config/                 # Typed config namespaces + Joi env validation
├── common/                 # Cross-cutting decorators, guards, filters, interceptors, contracts
├── infrastructure/         # Prisma, Redis, BullMQ root config, Winston logging
├── modules/                # Business modules (auth, users, health, wallets, assets, portfolios, notifications, ...)
├── blockchain/stellar/     # Stellar config, SEP-53 verification, Horizon lookup/matching, reconciliation service/queue/processor
├── ai/                     # AI provider boundary and orchestration foundation
└── risk/                   # Deterministic risk engine and admin risk-limit management
```

Controllers stay thin: they validate DTOs, extract request context (user, audit metadata), and
delegate to services. Services own business logic, including ownership checks and audit recording.
Infrastructure modules own external connections and are injected via Nest DI.

`StellarModule` exposes `StellarClientService` for network configuration, public-key validation,
SEP-53 wallet signature verification, and Horizon transaction/payment lookup, plus
`ReconciliationService`, `ReconciliationQueueService`, and the reconciliation BullMQ processor.
`AuthModule` (wallet login), `WalletsModule`, `AssetsModule`, `TransactionsModule`,
`DepositsModule`, and `WithdrawalsModule` import `StellarModule`; `TransactionsModule`,
`DepositsModule`, and `WithdrawalsModule` also import `RiskModule` and `AuditModule` and delegate
reconciliation to `ReconciliationService` while enqueuing jobs through `ReconciliationQueueService`.
`StellarModule` imports `AuditModule` and `NotificationsModule`; `NotificationsModule` registers
the notification BullMQ queue, imports `AuditModule`, exposes notification HTTP endpoints, and runs
the notification delivery processor. `StrategiesModule` imports `AuditModule` and exposes reads to
authenticated users with `ADMIN`-only catalog mutations. `AnalyticsModule` reads persisted
lifecycle records through Prisma for user-scoped overview and owned-portfolio summaries.
`ComplianceModule` imports `AuditModule`, exposes owner-scoped case creation/reads and
`ADVISOR`/`ADMIN` review transitions, and records compliance case audit events. `AuditModule`
provides append-only event recording plus the admin-only audit-log query/export controller and
query service. `VaultsModule` and `PortfoliosModule` import `AuditModule`; `RiskModule` imports
`AuditModule` for risk-limit audit events. No circular dependencies are introduced.

Risk evaluation for deposits/withdrawal authorizations/transaction authorizations runs inside a
Prisma interactive transaction that holds a per-user PostgreSQL advisory lock, so concurrent
requests cannot both consume the same daily risk allowance. Horizon reconciliation runs in
background BullMQ workers with deterministic job IDs (`reconcile-{resourceType}-{resourceId}`),
exponential retry backoff, and idempotent terminal skips; submission endpoints only enqueue jobs
and log/swallow enqueue failures, keeping manual reconciliation as a fallback. Terminal
reconciliation outcomes enqueue an in-app notification delivery job with a unique dedupe key.

## Request lifecycle

1. `requestIdMiddleware` assigns or forwards `x-request-id`.
2. Global `JwtAuthGuard` rejects non-public routes without a valid Bearer JWT. Public routes use
   `@Public()`.
3. Global `RolesGuard` enforces `@Roles(...)` metadata using the authenticated JWT role.
4. Global `ValidationPipe` enforces DTO validation (`whitelist`, `forbidNonWhitelisted`, `transform`).
5. Route handlers/services apply ownership checks for user-scoped resources.
6. `LoggingInterceptor` emits structured `http_request` logs.
7. `TransformInterceptor` wraps successful responses in the standard envelope. The admin audit-log
   CSV export writes the attachment response directly instead of wrapping it.
8. `AllExceptionsFilter` converts HTTP, Prisma, and unknown errors into the standard error envelope.

### Success envelope

```json
{
  "success": true,
  "data": {},
  "timestamp": "2026-01-01T00:00:00.000Z",
  "path": "/api/v1/health",
  "requestId": "..."
}
```

### Error envelope

```json
{
  "success": false,
  "statusCode": 400,
  "error": "Bad Request",
  "message": ["email must be an email"],
  "details": {},
  "timestamp": "2026-01-01T00:00:00.000Z",
  "path": "/api/v1/auth/register",
  "requestId": "..."
}
```

## Module status (through Phase 7)

| Area | Status |
| --- | --- |
| Configuration + env validation | Implemented (includes worker retry/backoff env vars) |
| Structured logging (Winston, JSON in production) | Implemented |
| Centralized error handling | Implemented |
| Health checks (app, PostgreSQL, Redis) | Implemented |
| Swagger/OpenAPI | Implemented (`/api/docs`) |
| Email/password auth + JWT guard | Implemented |
| Wallet-based auth (SEP-53 challenge/login, wallet-only accounts) | Implemented |
| Role guard (`@Roles`, admin-protected mutations) | Implemented |
| Users (`GET /users/me`) | Implemented |
| Audit logging (auth, wallet, asset, portfolio, transaction, vault, notification, compliance, export events) | Implemented |
| Audit-log API (admin-only filtered pagination, single reads, CSV export) | Implemented |
| Prisma schema, migrations, seed | Implemented |
| Redis + BullMQ configuration | Implemented (reconciliation and notification queues with workers) |
| Wallets: registration, ownership scoping, SEP-53 challenge verification | Implemented |
| Assets: global catalog CRUD (admin-only mutations) | Implemented |
| Portfolios: CRUD with per-user ownership | Implemented |
| Transactions: intent CRUD, ownership, verified-wallet rules, explicit risk authorization, hash attachment, automated Horizon reconciliation, cancellation | Implemented (backend does not build/sign/submit Stellar transactions) |
| Vaults: CRUD, ownership, portfolio/strategy references | Implemented (no Soroban contract mapping) |
| Deposits: creation, risk validation, ownership, submission hash, automated Horizon reconciliation, cancellation | Implemented (no full account/history indexing) |
| Withdrawals: creation, explicit risk authorization, ownership, submission hash, automated Horizon reconciliation, cancellation | Implemented (no backend signing/submission) |
| Notifications: in-app persistence, deduplicated delivery worker, list/get/read endpoints | Implemented (no external email/push/SMS provider) |
| Strategies | Admin-managed global catalog CRUD with validation, unique slugs, filters, audit events |
| Analytics | User-scoped lifecycle overview and owned-portfolio summaries from persisted transfer data; no pricing/FX/returns |
| Compliance | Owner-scoped case creation/reads and advisor/admin review workflow (`PENDING -> MANUAL_REVIEW -> PASSED/FAILED`); no external KYC/KYB or sanctions provider |
| AI layer | Config + provider boundary; no provider call implemented |
| Risk engine | Deterministic evaluation implemented; admin risk-limit CRUD; strategy records are catalog/reference data and are not yet consumed by risk evaluation or AI orchestration |
| Stellar/Soroban integration | Config, public-key validation, SEP-53 verification, Horizon transaction/payment lookup, background reconciliation workers and retries; transaction building/submission, full account/history indexing, and Soroban calls not implemented |

Dependency boundaries intentionally point inward: AI and automated flows must pass deterministic risk
policy validation and explicit authorization before any financial transaction can be submitted.
