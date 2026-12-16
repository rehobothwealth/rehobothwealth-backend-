# Deployment

## Development with Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

Compose starts PostgreSQL 16, Redis 7, and the API (development target with hot reload). The API
container runs `prisma migrate deploy` before starting Nest. Health checks verify Postgres, Redis,
and `/api/v1/health`. Swagger is available at `http://localhost:3000/api/docs`. BullMQ
reconciliation and notification workers run in-process inside the API by default; scale API
replicas carefully or split workers into dedicated processes if queue load grows.

## Production image

```bash
docker build --target production -t rehobothwealth-backend:latest .
docker run --env-file .env.production -p 3000:3000 rehobothwealth-backend:latest
```

The production image contains compiled `dist/`, production dependencies, and Prisma schema/migrations,
and runs as the unprivileged `node` user.

## Production checklist

- Replace `JWT_SECRET` with a high-entropy random value.
- Use managed PostgreSQL and Redis with TLS/auth where supported; set `REDIS_PASSWORD`.
- Restrict `CORS_ORIGINS` to trusted frontends; set `SWAGGER_ENABLED=false` if docs should not be public.
- Complete KYC/compliance requirements before enabling real funds.
- Run migrations as a release step: `npx prisma migrate deploy`.
- Keep AI disabled (`AI_ENABLED=false`) until provider/agent orchestration is implemented. The
  deterministic risk engine and explicit authorization flows for transaction/deposit/withdrawal
  lifecycles are implemented and controlled by the `RISK_MAX_*` ceilings (database limits can only
  tighten them); tune these ceilings for production and restrict admin access.
- Ensure Horizon connectivity (`STELLAR_HORIZON_URL`) is available for reconciliation; clients
  sign and submit Stellar transactions locally. Use testnet credentials only outside production.
- Redis is required for BullMQ queues/workers. Tune async worker settings with
  `RECONCILIATION_MAX_ATTEMPTS` (1–20, default 5), `RECONCILIATION_BACKOFF_MS` (100–3600000,
  default 5000), `NOTIFICATION_MAX_ATTEMPTS` (1–10, default 3), and `NOTIFICATION_BACKOFF_MS`
  (100–3600000, default 1000). Exhausted reconciliation retries leave records `SUBMITTED` for
  manual `POST /:resource/:id/reconcile`; notifications are in-app only and require no external
  provider.
- Health endpoint: `GET /api/v1/health`.
