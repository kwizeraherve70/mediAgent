# Operations

How to back up and restore MediAgent, watch that it is up, and what it can handle. Written 2026-11-25 (Phase 11).

## Backups and a tested restore

```bash
pnpm db:backup                                   # → backups/mediagent-<UTC time>.dump
pnpm db:restore-check backups/mediagent-….dump   # restores into a throwaway database and compares
```

- `scripts/db-backup.sh` runs `pg_dump` (custom format) against `DATABASE_URL`, from `.env` by default. It uses the `postgres:17-alpine` image, because an older `pg_dump` refuses to dump a newer server. This machine's host `pg_dump` is version 16.
- `scripts/db-restore-check.sh` restores the dump into a throwaway database in the local Postgres container. It compares the applied migrations and the row counts of the main tables with the source, then drops the throwaway database. It exits non-zero if anything differs. Take a fresh backup before checking, because the source keeps changing.
- `backups/` is git-ignored. Dumps contain patient data: store them encrypted and off the server, and apply the same retention as the live data.
- **Verified 2026-11-25:** a backup of the dev database restored with identical counts (13 migrations, every main table). A deliberately changed source made the check fail, as it should.
- **Production:** the database provider (`[Neon or Supabase — pending]`) also keeps its own point-in-time backups. Run `db:backup` nightly from a scheduler with a production `DATABASE_URL`, and `db:restore-check` at least monthly. Record each restore check here.

## Monitoring

- **Uptime:** point an uptime monitor (UptimeRobot, Better Stack, or similar) at `GET /api/v1/health/live` (the process answers) and `GET /api/v1/health/ready` (database and Redis reachable; 503 otherwise) every minute. Monitor the web app at `/en`. Health checks are never rate-limited.
- **Errors:** Sentry is in the API and the web app, and is off until `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` are set.
  - Only unexpected errors (500s and unhandled rejections) are reported.
  - Every data-collection category is switched off. Sentry 11 collects request and response bodies, headers, cookies, query strings, user info, AI prompts and outputs, database and queue payloads, and stack-frame variables **by default**. Emails and phone numbers are also masked in messages and breadcrumbs.
  - There is no performance tracing and no session replay.
- **Logs:** pino JSON on stdout. Emails are masked, and codes and tokens are never logged.
- **Agent:** Langfuse, when its keys are set (see architecture).

## Request limits

| Limit                                                  | Default             | Notes                                                      |
| ------------------------------------------------------ | ------------------- | ---------------------------------------------------------- |
| Every request, per IP                                  | 1,500 / 5 min       | Health checks excluded. A clinic's staff may share one IP. |
| Every signed-in request, per account                   | 900 / 5 min         | Staff member or patient                                    |
| Webhooks (WhatsApp, Vapi), per IP                      | 1,200 / min         | Meta and Vapi send bursts and retries                      |
| Login, codes, password reset, public booking, web chat | stricter, per route | Unchanged since earlier phases                             |

- The limits are fixed windows in Redis, shared by every API process. If Redis is down, requests are allowed and the error is logged.
- Values are in `API_LIMITS` (`apps/api/src/routes.ts`).
- `RATE_LIMITS=off` disables them for local load tests. The API refuses to start with it in production.

## Load test

```bash
RATE_LIMITS=off RUN_WORKERS=false node apps/api/dist/server.js   # with .env loaded; after pnpm build
node scripts/load-test.mjs --users 50 --seconds 30
```

Each virtual user repeats what a patient's browser fetches when booking: the hospital page, the directory, and a week of free times for a department. As the admin, it also opens the 30-day report about one time in ten.

**Results, 2026-11-25** (one API process, production build; dev laptop with 4 cores; Postgres 17 in Docker; seed data):

| Endpoint            | p50      | p95      | p99      | Errors |
| ------------------- | -------- | -------- | -------- | ------ |
| Hospital page       | 209 ms   | 360 ms   | 506 ms   | 0      |
| Directory           | 549 ms   | 728 ms   | 797 ms   | 0      |
| Free times (7 days) | 1,151 ms | 1,380 ms | 1,441 ms | 0      |
| Report (30 days)    | 770 ms   | 985 ms   | 1,172 ms | 0      |

That's 50 users clicking with no pause: 2,420 requests in 32 s (76 req/s) and **0 errors**. With one user, each request takes 7–55 ms.

- **The ceiling is one Node process's CPU.** Prisma 7 compiles each query in JavaScript, about 2 ms of CPU per query, and the API ran at ~80% of one core. Postgres itself did 1,175 simple queries/s across 10 connections.
- **To handle more,** run more API processes behind a load balancer. Live chat updates (Redis pub/sub), turn locks (database) and rate limits (Redis) already work across processes.
- **The heaviest endpoint is free times for a department.** It loads each doctor's schedule separately (several queries per doctor), so batching those queries is the first optimisation if a hospital grows.
- **Found while testing:** the local Postgres container still carried a 0.3-CPU cap left over from the Phase 3 stress test. It capped everything at about 250 queries/s, and it explains why the test suite had become slow. The container was recreated from `docker-compose.yml` (no cap); its data is in the named volume and was kept.
