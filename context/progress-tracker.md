# Progress Tracker

Update this file whenever the current phase, active feature, or implementation state changes.

## Current Phase

- **Phase 1 · Data model, auth, multi-tenancy: done (2026-11-21).** Backend complete and verified. The Phase 1 "done when" criterion is met: `test/tenancy.test.ts` proves Hospital A staff and patients get 403 on Hospital B. Phase 0 still has two open items: staging deploy and CI running on GitHub.

## Current Goal

- The developer reviews Phase 1, runs `git init` and pushes so CI runs, and picks hosting. Then Phase 2 starts: the admin dashboard, which includes the web login and reset/verify pages that consume the Phase 1 auth API.

## Roadmap

Phase numbers match `docs/PLAN.md`. Phases 0–7 are the MVP and the pilot gate.

| Phase                        | Work                                                                                                                        | Status                        | Needs from developer / clinic        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------ |
| 0 · Foundations              | Monorepo, Docker Compose (Postgres + Redis), lint/format, env validation, CI, staging deploy, next-intl shell, theme tokens | 🟡 Done except staging deploy | Hosting choice, DB provider          |
| 1 · Data + auth + tenancy    | Prisma schema, Argon2, JWT and refresh tokens, RBAC and tenant middleware, patient OTP, cross-tenant tests                  | ✅ Done (backend)             | SMS provider (for OTP)               |
| 2 · Hospital & doctor config | Admin dashboard: profile, departments, doctors, hours, breaks, blocks, holidays, policies                                   | —                             | Pilot clinic departments and doctors |
| 3 · Scheduling engine        | Availability service, exclusion constraint, holds, state machine, reschedule, idempotency, concurrency test                 | —                             | Booking policy defaults              |
| 4 · Booking without AI       | Patient manual booking, my appointments, doctor dashboard, reception board                                                  | —                             | —                                    |
| 5 · Notifications            | Outbox, BullMQ workers, Resend, SMS, 24h/1h reminders, notification log                                                     | —                             | Provider accounts, sender ID         |
| 6 · AI agent (web chat)      | LangGraph graph, tools, guardrails, prompts in 3 locales, checkpointer, tracing, eval suite                                 | —                             | Groq key, Kinyarwanda test result    |
| 7 · Handoff & monitoring     | Reception inbox, takeover and hand-back, tool-call audit view                                                               | —                             | —                                    |
| 8 · WhatsApp                 | Cloud API adapter, approved templates, 24h-window handling                                                                  | —                             | Meta Business verification, number   |
| 9 · Voice                    | Vapi integration, voice prompts, Kinyarwanda STT check                                                                      | —                             | Vapi account, phone number           |
| 10 · Analytics               | Reports: channel mix, AI resolution, no-shows, utilization                                                                  | —                             | —                                    |
| 11 · Hardening & compliance  | Rate limits, backups and restore test, Sentry, load test, privacy/consent, NCSA                                             | —                             | Legal texts, DPO contact             |
| 12 · SaaS layer              | Platform console, onboarding wizard, plans, MoMo/Airtel billing                                                             | —                             | Pricing, payment provider            |

## Completed

- 2026-11-21: Reviewed the project brief and wrote `docs/PLAN.md` (phases 0–12 and the gaps found).
- 2026-11-21: Saved the brief as `source-material/project-brief.md`. Created the `context/` files, `AGENTS.md`, and `CLAUDE.md`.
- 2026-11-21: Launched the full stack with `pnpm infra:up` + `pnpm dev`. `/api/v1/health/ready` → 200 with `database: up, redis: up`. `http://localhost:3000` → `/en` renders.
- 2026-11-21: **Phase 0 skeleton.**
  - Root: pnpm 12 workspaces + Turborepo, Prettier (+ Tailwind plugin), `.editorconfig`, `.nvmrc` (22), `.env.example` (single root `.env`), `docker-compose.yml` (Postgres 17 + Redis 7), `.github/workflows/ci.yml`, `README.md`, `allowBuilds` in `pnpm-workspace.yaml`.
  - `packages/config`: tsconfig presets (base/node/library/nextjs) and ESLint flat presets (base/node/next) with import ordering, `no-explicit-any`, and `no-console`.
  - `packages/shared`: constants (roles, appointment statuses + active statuses, channels, locales, timezone) and Zod schemas (E.164 phone, ids, ISO datetime, `ApiError`, health).
  - `packages/db`: Prisma 7 (`prisma.config.ts`, `prisma-client` generator → `src/generated/`, `@prisma/adapter-pg`), a `createPrismaClient()` factory, and a no-op seed. No models yet.
  - `apps/api`: Express 5 with a composition root in `server.ts` (the only place infra is created), `createApp(deps)`, `config/env.ts` (Zod, fail-fast), `infra/{database,redis}.ts`, `lib/{errors,logger,timeout}.ts`, `middleware/{error-handler,not-found}.ts`, a `modules/health` module (`/api/v1/health/live` and `/ready` with per-dependency checks and a 2s timeout), and graceful shutdown. Built with tsup.
  - `apps/web`: Next 16 + next-intl 4 (`en`/`rw`/`fr`, `proxy.ts`, typed message keys), Tailwind v4 tokens with the default palette disabled, `next/font` (Inter + Plus Jakarta Sans), `PublicHeader`, `LocaleSwitcher`, a placeholder landing page `/`, and a localized 404.
  - **Verified:** `pnpm format:check`, `lint`, `typecheck`, `test` (13 tests: shared 5, api 6, web 2), and `build` all pass from the root.
    - API: the built server ran against real Postgres in Docker. `live` → 200, `ready` → 503 with `database: up, redis: down` (Redis wasn't running), unknown route → 404 in the shared error shape, clean SIGTERM shutdown.
    - Web: production server. `/` → 307 to `/en`, or to `/fr` with `Accept-Language: fr`. `/en`, `/rw`, `/fr` render the right `<html lang>` and translated h1. `/xx/nope` → 404 with localized UI in headless Chrome. Screenshots at 1280 px and at a true 375 px look correct.
  - **Not yet verified:**
    - CI on GitHub: the project isn't a git repository yet.
    - `rw`/`fr` copy: drafts that need native-speaker review.

- 2026-11-21: **Phase 1: data model, auth, multi-tenancy.**
  - Migration `init_tenancy_auth`: Hospital, User, Membership, Patient, UserToken, OtpCode, RefreshToken, AuditLog, plus hand-written CHECK constraints (refresh-token subject, lowercase email, E.164 phones).
  - Seed (`pnpm db:seed`, idempotent): 2 hospitals (CityCare, Hillside), a super admin, admin/reception/doctor at CityCare, admin at Hillside, 1 patient. Dev credentials are documented at the top of `packages/db/prisma/seed.ts`.
  - API:
    - Staff auth: login, refresh rotation with reuse detection, logout, me, forgot/reset password, send/verify email.
    - Patient OTP: request, verify, refresh, logout, me.
    - Middleware: `authenticate`, `tenant`, `requireRole`, and other guards.
    - Redis rate limiter.
    - `audit` module (login, failed login, reuse detection, reset, email verified, patient login).
    - `hospitals` module: `GET /hospitals/:id`, `/members`, `/public/hospitals/:slug`.
    - Dev SMS/email senders behind interfaces.
    - Locale templates (en/rw/fr) for OTP, reset, and verification messages.
  - Shared: auth and hospital Zod schemas and DTO types.
  - Tests: an integration harness against the auto-created `mediagent_test` database, with fake SMS, mailer, and clock.
  - **Verified:**
    - 69 API tests pass: staff 23, patient 15, password/email 8, tenancy matrix 15, DB constraints 4, health/env 8. Shared (5) and web (2) also pass.
    - `pnpm lint`, `typecheck`, `build`, and `format:check` pass.
    - Manual check against the running dev server with seed data: doctor → members 403 `FORBIDDEN_ROLE`, admin → members 200, CityCare admin → Hillside 403 `FORBIDDEN_TENANT`, patient OTP 202 with the code in the dev log.
  - **Not yet verified:**
    - CI with the Postgres service (no git remote yet).
    - Real SMS/email delivery (Phase 5).
    - `rw`/`fr` auth message wording (native-speaker review).

## In Progress

- None.

## Next Up

- Finish Phase 0: `git init` and push to GitHub so CI runs, and set up the staging deploy once hosting is chosen.
- Phase 2, unit 1: web auth shell. Staff `/login`, `/reset-password`, `/verify-email` pages, a typed API client with access-token-in-memory + silent refresh, and a protected `(dashboard)` layout.
- Phase 2, unit 2: Department + Doctor schema migration and admin CRUD endpoints (each added to the tenancy matrix).

## Known Issues

- **404 server render:** for unknown localized paths (`/en/nope`), Next 16 returns HTTP 404 with its error-recovery HTML shell (`<html id="__next_error__">`), and the localized not-found UI renders on the client. Users with JavaScript see the correct page. Clients without JavaScript see a blank page. Bisected: it isn't caused by the not-found component, `generateMetadata`, or `generateStaticParams`. Revisit by trying `experimental.globalNotFound`, or after a Next upgrade.
- **Port 3000 can be taken on the dev machine** by the VS Code "crossnote" (Markdown Preview Enhanced) server while a preview is open. Close that preview or run the web app with `pnpm --filter @mediagent/web exec next dev --port 3100`.
- **Pinned major versions:** TypeScript stays on `~6.0` (typescript-eslint supports < 6.1) and ESLint on `^9` (`eslint-config-next` plugins don't support 10). Prisma CLI and client are pinned to `~7.10.1`, because the `latest` CLI tag resolved to an `8.0.0-rc`. Revisit each when the ecosystem catches up.
- **`apps/web/AGENTS.md`** is generated by `next dev` and points agents to the version-matched docs in `node_modules/next/dist/docs/`. Keep it. The root `AGENTS.md` is ours.

## Open Questions

### 🚫 Launch blockers

- **Placeholders** (search the files for `[`):
  - **Tagline:** `[Tagline to confirm]`
  - **Emergency guidance:** `[Emergency number — 912 to confirm with pilot clinic]` and the exact wording
  - **Pilot clinic:** `[Pilot clinic name]`, address, contacts, departments, doctors, real booking policies
  - **Providers:** `[Neon or Supabase — pending]`, `[SMS provider — Pindo / Africa's Talking]`, `[LangSmith or Langfuse — pending]`, `[model pending Kinyarwanda test]`
- **Compliance:** whether to register with NCSA under Law No. 058/2021, the privacy policy and terms text, the patient consent wording, and data retention periods.
- **WhatsApp:** Meta Business verification and approved message templates (reminders fall outside the 24-hour window).
- **Kinyarwanda quality:** the LLM and STT may not handle Kinyarwanda well enough. Run the test in Phase 0 or 1, because the result may change the LLM provider.

### Design & content to confirm

- Approve the proposed theme in `ui-context.md` (teal / Plus Jakarta Sans + Inter), or supply a design.
- Logo and brand assets for MediAgent AI.
- Native-speaker review of the `rw` and `fr` UI, notification, and prompt text.

### Decisions pending

- **Production bootstrap:** how the first super admin and pilot hospital are created outside dev (a CLI script vs. the Phase 12 platform console). Needed before the pilot.

- **Hosting:** where the web app, API, Redis, and workers run (e.g. Vercel + Railway, or a single VPS with Docker).
- **Doctor approval default:** auto-confirm, or `PENDING` until the doctor approves?
- **Hold duration** (default 5 minutes), **booking horizon** (default 30 days), **cancellation cutoff** (default 2 hours).
- **Waitlist** when no slots are free: in MVP or later?
- **No-show policy:** limits after repeated no-shows?
- **Bulk reschedule** when a doctor cancels a day: the flow and its message wording.
- **Domain**, analytics tool, favicon.

## Architecture Decisions

- 2026-11-21: **Tenant isolation:** tenant middleware + repositories that take `hospitalId` explicitly + the cross-tenant test matrix. Postgres RLS is deferred: it adds per-request `SET` plumbing that's awkward with a pooled Prisma adapter. Revisit in Phase 11 hardening as defense in depth.
- 2026-11-21: Roles are looked up per request instead of embedded in the JWT, so membership changes apply immediately (one indexed query per tenant request).
- 2026-11-21: Refresh-token families with reuse detection. A concurrent-refresh race returns 401 without revoking the family, to avoid logging out users with two tabs open.
- 2026-11-21: Rate limiter fails open if Redis is down. Availability is preferred over strictness. Revisit for OTP (SMS cost) when real SMS goes live in Phase 5.
- 2026-11-21: Patients are per hospital: the same phone at two hospitals is two patient records (matches the brief's "hospital-specific patient identifier").
- 2026-11-21: Department/Doctor moved to Phase 2 and Appointment to Phase 3 (PLAN listed them in Phase 1). Each table ships with the phase that uses it.

- 2026-11-21: Stack: Next.js + Express + PostgreSQL/Prisma + LangGraph/Groq + Redis/BullMQ (from the brief).
- 2026-11-21: Separate Express API. Next.js holds no business logic and no database access (default).
- 2026-11-21: Postgres exclusion constraint plus `HELD` status with an expiry for double-booking protection (plan).
- 2026-11-21: Outbox pattern for notifications (plan).
- 2026-11-21: Languages `en`/`rw`/`fr` from day one with next-intl (user decision).
- 2026-11-21: Target is a real product with a pilot clinic, so compliance is in scope (user decision).
- 2026-11-21: Proposed theme, pending approval (default).
- 2026-11-21: pnpm + Turborepo, shadcn/ui, Vitest/Playwright, phone OTP for patients (defaults).
- 2026-11-21: Unconfirmed facts are shown as bracketed placeholders.
- 2026-11-21: API uses dependency injection. `server.ts` is the only composition root, `infra/` holds external connections, and modules receive deps through `create…Router(deps)` (separation of concerns, testable with fakes).
- 2026-11-21: Workspace packages ship TypeScript source. The API bundles them with tsup (and a `createRequire` banner for CommonJS deps such as `pg`). Next transpiles them with `transpilePackages`.
- 2026-11-21: The default Tailwind palette is disabled (`--color-*: initial`), which enforces token-only styling.

## Session Notes

- Commands are defined in Phase 0: `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm eval`, `pnpm db:migrate`, `pnpm db:seed`.
- Local infrastructure: `docker compose up -d` (Postgres + Redis).
