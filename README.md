# MediAgent AI

AI-powered appointment booking and patient communication for hospitals, clinics, and independent doctors, on the web, WhatsApp, and voice.

Start with [`AGENTS.md`](AGENTS.md) and the files in [`context/`](context/). The phased plan is in [`docs/PLAN.md`](docs/PLAN.md).

## Requirements

- Node 22+ (`.nvmrc`)
- pnpm 12 (`corepack enable pnpm`)
- Docker (for local Postgres and Redis)

## Getting started

```bash
cp .env.example .env      # one env file at the repo root
pnpm install              # also generates the Prisma client
pnpm infra:up             # Postgres :5432 + Redis :6379
pnpm dev                  # web → http://localhost:3000, API → http://localhost:4000/api/v1
```

Health checks: `GET /api/v1/health/live` and `GET /api/v1/health/ready` (database and Redis).

## Workspace

| Path              | Package             | Purpose                                                                                |
| ----------------- | ------------------- | -------------------------------------------------------------------------------------- |
| `apps/web`        | `@mediagent/web`    | Next.js UI (patient, doctor, and staff screens). No business logic, no database access |
| `apps/api`        | `@mediagent/api`    | Express REST API: auth, booking engine, AI agent, channels, jobs                       |
| `packages/db`     | `@mediagent/db`     | Prisma schema, migrations, client factory                                              |
| `packages/shared` | `@mediagent/shared` | Zod schemas, constants, and types shared by web, API, and agent                        |
| `packages/config` | `@mediagent/config` | Shared tsconfig and ESLint presets                                                     |

## Scripts (run from the root)

| Command                                                 | What it does                   |
| ------------------------------------------------------- | ------------------------------ |
| `pnpm dev`                                              | Run web + API in watch mode    |
| `pnpm build`                                            | Build everything               |
| `pnpm lint` / `pnpm typecheck` / `pnpm test`            | Quality gates (also run in CI) |
| `pnpm format` / `pnpm format:check`                     | Prettier                       |
| `pnpm db:migrate` / `pnpm db:seed` / `pnpm db:generate` | Prisma                         |
| `pnpm infra:up` / `pnpm infra:down`                     | Local Docker services          |
