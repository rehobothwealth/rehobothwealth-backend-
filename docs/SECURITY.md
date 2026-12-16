# Security

## Implemented controls (through Phase 7)

- Environment validation with Joi (`src/config/validation.schema.ts`); `JWT_SECRET` must be at least
  32 characters; risk-policy ceilings must be positive decimals with up to 10 fractional digits.
- Passwords hashed with bcrypt (cost 12); `passwordHash` is never selected for public responses.
  Wallet-only accounts have no password hash and cannot use password login.
- Global JWT authentication guard with explicit `@Public()` opt-out, followed by a global
  `RolesGuard` for role-restricted routes (`ADMIN` required for asset/strategy mutations,
  risk-limit management, and audit-log access; `ADVISOR` or `ADMIN` required for compliance case
  review).
- DTO validation with whitelist and `forbidNonWhitelisted` to prevent unexpected mass assignment;
  private keys/unknown fields are rejected.
- Wallet ownership verification and wallet login use SEP-53 signed challenges:
  - random 32-byte nonce per challenge, bound to app, network, wallet address, issue/expiry time;
  - configurable short TTL (`WALLET_CHALLENGE_TTL_SECONDS`, default 300s, 60–3600s);
  - challenges are single-use, consumed atomically, and invalidated when a newer challenge is issued;
  - malformed signatures, tampered messages, wrong keys, expired/used challenges are rejected;
  - wallets remain `verified = false` until verification succeeds;
  - wallet login marks existing linked wallets verified only after a valid signature and rejects
    non-active accounts; failed signature attempts are audited.
- Per-user ownership scoping on wallets, portfolios, transactions, vaults, deposits, and
  withdrawals: queries include `userId` and cross-user access returns `404` without leaking
  resource existence.
- Deterministic risk policy (`RiskEngineService`, `RiskLimitsService`):
  - no AI or external model is involved; evaluation is deterministic arithmetic against configured
    ceilings (`RISK_MAX_*` env vars) and enabled `risk_limits` rows;
  - database limits can only tighten environment ceilings (effective limit is the minimum of
    applicable sources); admin endpoints manage `GLOBAL` and `USER` scoped limits and audit changes;
  - per-action and UTC daily limits cover transactions, withdrawals, and deposits;
  - daily transaction/withdrawal volume counts committed (`AUTHORIZED`/`SUBMITTED`/`CONFIRMED`)
    records authorized since the start of the UTC day; daily deposits count `PENDING`,
    `SUBMITTED`, and `CONFIRMED` records created since the start of the UTC day;
  - denied evaluations return `422` with reasons/checks, store the risk decision, leave the record
    unexecuted, and record `*.risk_rejected` audit events;
  - risk evaluation and status transition are executed in a PostgreSQL transaction holding a
    per-user advisory lock, preventing concurrent requests from bypassing daily limits.
- Explicit authorization:
  - `POST /transactions/:id/authorize` and `POST /withdrawals/:id/authorize` require
    `confirm: true` in the request body; missing/false confirmation is rejected (`400`);
  - only `PENDING` records can be authorized; allowed records transition atomically to `AUTHORIZED`
    with `authorizedAt` and stored risk decision;
  - pending/authorized records can be cancelled; submitted/confirmed/failed records cannot.
- Transaction/deposit/withdrawal lifecycle integrity:
  - clients cannot set `status`, `stellarTxHash`, `riskDecision`, timestamps, or failure reasons via
    create/update DTOs;
  - a client-submitted `stellarTxHash` must be a 64-character hexadecimal hash, is accepted only
    after authorization (or pending deposit submission), and is rejected (`409`) if already used by
    another transaction/deposit/withdrawal;
  - state transitions use guarded updates (`updateMany` with expected current status);
  - confirmed status requires Horizon reconciliation of a successful transaction and a matching
    payment operation (direction, asset code/issuer for catalog assets, and exact decimal amount);
    unsuccessful or non-matching transactions become `FAILED`; transactions not yet visible on
    Horizon remain `SUBMITTED`; Horizon outages return `503` without changing status;
  - the backend never stores, requests, builds, signs, or submits private keys/signed XDR.
- Asynchronous reconciliation and notifications (Phase 5):
  - submission enqueues deterministic BullMQ jobs (`jobId` derived from resource type/id) with
    exponential retries for not-yet-indexed transactions and transient Horizon errors;
  - workers reuse the same Horizon verification/payment-matching logic as the manual endpoint;
    terminal state transitions remain status-guarded and idempotent, and duplicate/concurrent jobs
    skip already-terminal records;
  - worker retries never trust client-supplied hashes as settlement proof; exhausted retries leave
    records `SUBMITTED` for manual reconciliation instead of forcing confirmation/failure;
  - enqueue failures are logged and never bypass lifecycle validation or roll back a valid
    submission;
  - reconciliation notifications use unique dedupe keys (`reconciliation:{resourceType}:{resourceId}`)
    and created atomically with conflict recovery, so retries/concurrency cannot duplicate them;
  - notification endpoints (`GET /notifications`, `GET /notifications/:id`,
    `POST /notifications/:id/read`) are owner-scoped and return `404` for another user's records;
    read transitions are guarded (`SENT -> READ`, idempotent) and audited as `notification.read`;
  - notification delivery is persisted in PostgreSQL and marked delivered by the worker; no
    external channel credentials/providers are configured.
- Strategy catalog and analytics (Phase 6):
  - strategy mutations (`POST`/`PATCH`/`DELETE /strategies`) require `ADMIN`; reads are available
    to any authenticated user; slug/name/description/category/status are validated and mutation
    events are audited;
  - analytics endpoints require authentication and scope every query to the authenticated user;
    portfolio analytics also verify portfolio ownership (`404` for another user’s portfolio);
  - analytics output is derived only from persisted lifecycle rows in native asset units; no
    fabricated market prices, FX rates, valuations, or performance returns are generated, and
    responses include explicit limitation notes.
- Compliance case workflow and audit-log API (Phase 7):
  - authenticated users create cases only for themselves; `entityId` defaults to the user for
    `USER` cases and is ownership-checked for wallets, portfolios, vaults, transactions, deposits,
    and withdrawals (`404` for another user’s entity);
  - clients cannot set case status or completion timestamps; cases always start `PENDING`;
  - regular users list/read only their own cases (`404` for another user’s case); `ADVISOR` and
    `ADMIN` users list/read all cases and are the only roles allowed to call the review endpoint;
  - reviewer transitions follow `PENDING -> MANUAL_REVIEW|PASSED|FAILED` and
    `MANUAL_REVIEW -> PASSED|FAILED`; `PASSED`/`FAILED` are final; updates are guarded by current
    status (`409` on invalid or concurrent transitions);
  - case `details` reject keys matching private-key/secret/seed/mnemonic/password/signed-XDR
    patterns recursively and are capped at 10,000 serialized bytes;
  - compliance case create/review events are audited (`compliance_case.created`,
    `compliance_case.reviewed`) without storing case detail payloads in audit metadata;
  - audit-log list/get/export endpoints require `ADMIN`; pagination is bounded (`pageSize` max
    200), date ranges are validated (`from <= to`), and exports are capped at 5,000 rows;
  - CSV export escapes values and neutralizes spreadsheet formula prefixes; responses are sent as
    `text/csv` attachments; every successful export records an `audit_log.exported` audit event.
- Vault portfolio references are ownership-checked and strategy references must exist.
- Auth, wallet registration/challenge/verification/login, asset mutations, strategy mutations,
  portfolio mutations, transaction lifecycle mutations, vault mutations, deposit/withdrawal
  lifecycle mutations, notification reads, risk-limit mutations, compliance case mutations, and
  audit-log exports are recorded in `audit_logs` with request metadata (IP, user agent, request ID).
- Consistent error responses avoid leaking stack traces or internal error details.
- Request IDs (`x-request-id`) propagated for tracing; structured JSON logs in production.
- Dockerfile runs production image as non-root `node` user.
- CI includes dependency audit (`npm audit --audit-level=high --omit=dev`) and CodeQL analysis.

## Hard rules

- Never commit `.env` or real secrets; only `.env.example` with safe examples.
- Never store or log private wallet keys or seed phrases. Clients sign challenge messages and
  Stellar transactions locally; the API accepts only public addresses, challenge IDs, signatures,
  public transaction hashes, and lifecycle inputs.
- Never trust a wallet address without signature verification; wallet records default to
  `verified = false`, and transaction/deposit/withdrawal intents only accept verified owned
  wallets.
- Never trust a client-supplied transaction hash as proof of settlement; `CONFIRMED` requires
  Horizon verification of a successful transaction and matching payment details.
- Never allow AI output to trigger financial transactions without deterministic risk validation and
  explicit authorization; no AI transaction execution path exists, and outbound intents require both
  a passing deterministic risk decision and `confirm: true`.
- Never expose secrets or API keys in API responses, error messages, or health checks.

## Reporting

Report vulnerabilities privately to the maintainers. Do not open public issues for exploitable
problems.
