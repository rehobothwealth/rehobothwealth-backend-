# Contributing

## Setup

```bash
cp .env.example .env
npm install
npm run prisma:generate
docker compose up -d postgres redis
npm run prisma:migrate:deploy
npm run start:dev
```

## Before opening a pull request

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run test:e2e   # requires PostgreSQL and Redis (and applied migrations)
npm run build
```

## Conventions

- Keep controllers thin; business logic belongs in services.
- Use DTOs with class-validator for all request bodies.
- Mark genuinely public routes with `@Public()`; everything else is protected by the global JWT guard.
- Do not add endpoints that return fabricated business data. If an integration is unfinished, leave
  it clearly unimplemented and document it.
- Security rules in `docs/SECURITY.md` are mandatory.
- Keep infrastructure in `src/infrastructure` and domain modules in `src/modules`.
- Avoid circular module dependencies.
