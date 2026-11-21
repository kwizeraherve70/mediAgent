# Architecture Context

## Stack

| Layer         | Technology                                                                                                   | Role                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Monorepo      | pnpm 12 workspaces + Turborepo 2                                                                             | One repo for web, api, and shared packages                                             |
| Language      | TypeScript ~6.0 (pinned: typescript-eslint doesn't support TS 7 yet)                                         | Strict everywhere                                                                      |
| Frontend      | Next.js 16 (App Router) + React 19                                                                           | Patient pages, chat UI, staff dashboards                                               |
| Styling       | Tailwind CSS v4 + shadcn/ui (Radix) primitives                                                               | Tokens in `apps/web/src/styles/globals.css`                                            |
| i18n          | next-intl 4                                                                                                  | `en` / `rw` / `fr`, locale-prefixed routes (`/en/...`), locale proxy in `src/proxy.ts` |
| Icons         | lucide-react                                                                                                 |                                                                                        |
| API           | Node 22 + Express 5 (REST, `/api/v1`), pino logging, tsx (dev), tsup (build)                                 | Auth, business logic, booking, permissions                                             |
| Validation    | Zod (`packages/shared`)                                                                                      | One schema set for web forms, API, and agent tools                                     |
| Database      | PostgreSQL 17 (`[Neon or Supabase — pending]`) + Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`) | Source of truth; raw SQL for constraints                                               |
| Queue / cache | Redis + BullMQ                                                                                               | Notifications, reminders, hold cleanup                                                 |
| AI agent      | LangGraph.js + LangChain.js + Groq (`[model pending Kinyarwanda test]`)                                      | Tool-calling scheduling agent                                                          |
| Agent tracing | `[LangSmith or Langfuse — pending]`                                                                          | Traces, eval runs                                                                      |
| Voice         | Vapi (TTS provider inside Vapi, ElevenLabs optional)                                                         | Phone booking, Phase 9                                                                 |
| Messaging     | WhatsApp Cloud API · Resend (email) · `[SMS provider — Pindo / Africa's Talking]`                            |                                                                                        |
| Testing       | Vitest 5 · Supertest · Playwright                                                                            |
| Linting       | ESLint 9 flat config (pinned: Next's plugins don't support ESLint 10 yet) + Prettier                         | Shared in `packages/config/eslint/`                                                    | Unit, API/integration, E2E |
| Errors        | Sentry                                                                                                       | web + api                                                                              |
| Runtime       | Docker / Docker Compose                                                                                      | Local Postgres + Redis; deploy images                                                  |

This is a full-stack system: a Next.js frontend talks to a separate Express API over REST. **Next.js does not hold business logic or touch the database.** It renders UI and calls the API. All booking, auth, and agent logic lives in `apps/api`.

## Folder Structure

```
apps/
├── web/                         Next.js frontend
│   ├── e2e/                     Playwright specs
│   ├── messages/                en.json, rw.json, fr.json
│   └── src/
│       ├── proxy.ts             next-intl locale detection/redirect (Next 16 name for middleware)
│       ├── global.d.ts          next-intl type augmentation (typed message keys)
│       ├── app/[locale]/
│       │   ├── layout.tsx       <html>, fonts, NextIntlClientProvider
│       │   ├── not-found.tsx    + [...rest]/page.tsx → localized 404
│       │   ├── (public)/        / (placeholder landing), /h/[slug], /h/[slug]/chat, /h/[slug]/book, /login, /verify
│       │   ├── (patient)/       /me/appointments
│       │   └── (dashboard)/     /dashboard/admin|reception|doctor, /platform
│       ├── features/<feature>/  booking, chat, schedule, inbox, admin — feature UI + hooks
│       ├── components/ui/       shadcn primitives (Button, Input, Dialog…)
│       ├── components/layout/   AppShell, Sidebar, PublicHeader
│       ├── components/common/   SlotCard, StatusBadge, EmptyState, DataTable
│       ├── lib/                 api client, formatDate (Africa/Kigali), cn()
│       ├── i18n/                routing.ts, request.ts, navigation.ts, messages.test.ts
│       └── styles/globals.css   Tailwind @theme tokens
└── api/                         Express API
    ├── evals/                   agent conversation cases (*.eval.ts)
    ├── test/                    integration tests against the real `mediagent_test` database (setup/ creates + migrates it)
    └── src/
        ├── server.ts            composition root: creates infra, wires deps, listens, shuts down
        ├── app.ts               createApp(deps): middleware + routers, no I/O
        ├── routes.ts            mounts every module router under /api/v1
        ├── config/env.ts        Zod-validated env
        ├── infra/               external systems: database.ts, redis.ts, redis-rate-limiter.ts, messaging.ts (SMS/email senders)
        ├── middleware/          authenticate, tenant, guards (requireStaff/Patient/SuperAdmin, requireRole), rate-limit, error-handler, not-found
        ├── modules/<module>/    routes.ts, controller.ts, service.ts, repo.ts
        │                        health, audit, auth, hospitals (built); departments, doctors, availability,
        │                        appointments, patients, notifications, conversations, reports
        ├── agent/               graph.ts, tools/, prompts/, guardrails/
        ├── channels/            web.ts, whatsapp.ts, voice.ts (adapters → agent)
        ├── jobs/                queues.ts, workers/ (notify, reminders, holds, outbox)
        ├── types/               auth.ts (AuthContext, TenantContext), express.d.ts (req.auth, req.tenant)
        └── lib/                 pure helpers: errors, logger, timeout, clock, crypto, password, jwt, rate-limiter, mask
packages/
├── db/                          prisma.config.ts, prisma/{schema.prisma,migrations/,seed.ts}, src/client.ts
│                                (generated client in src/generated/ — gitignored)
├── shared/                      src/schemas/ (Zod: common, error, health), src/constants/ (roles, statuses, channels, locales)
└── config/                      tsconfig/{base,node,library,nextjs}.json, eslint/{base,node,next}.js
docs/PLAN.md                     phased plan
source-material/                 read-only brief
docker-compose.yml               local Postgres + Redis only
.github/workflows/ci.yml         format, lint, typecheck, test, build
.env.example                     the single env file lives at the repo root
```

Import alias: `@/` → `src/` in each app. Packages are imported as `@mediagent/db`, `@mediagent/shared`.

## System Boundaries

- `apps/web` handles UI and API calls only. No Prisma import, no secrets except public env.
- `server.ts` is the **only** file that creates real infrastructure (Prisma, Redis). Everything else receives dependencies as arguments, so modules are testable with fakes.
- `infra/` wraps external connections. Modules never import `infra/` directly. They receive what they need through their `create…Router(deps)` factory.
- `modules/*/routes.ts` define routing and middleware. `controller.ts` parses input with Zod and maps to HTTP. `service.ts` holds business rules and transactions. `repo.ts` holds Prisma queries. Controllers never call Prisma directly.
- `agent/tools/` contains thin wrappers that call **services**, never Prisma. Identity (`hospitalId`, `patientId`) comes from the session context, never from LLM arguments.
- `channels/` translate WhatsApp, Vapi, or web payloads into agent input and agent output back into channel messages. No business logic.
- `jobs/workers/` run outside the request cycle. They read the outbox and notification jobs.
- `packages/shared` contains pure TypeScript and Zod only. No Node or React imports.
- `source-material/` is read-only and is never imported.

## Data Model

| Entity                            | Key fields / notes                                                                                               |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Hospital                          | id, slug, name, address, contacts, timezone (`Africa/Kigali`), defaultLocale, plan                               |
| User                              | id, email, phone, passwordHash (staff), locale                                                                   |
| Membership                        | userId, hospitalId, role (`HOSPITAL_ADMIN`/`RECEPTIONIST`/`DOCTOR`); Super Admin is a flag on User               |
| Department                        | hospitalId, name (i18n), description, serviceKeywords[]                                                          |
| Doctor                            | hospitalId, userId, departmentId, title, slotMinutes, maxDailyBookings, minNoticeMinutes, requiresApproval       |
| WorkingHours                      | doctorId, weekday, start, end (local time) · Break: doctorId, weekday, start, end                                |
| TimeBlock                         | doctorId, startsAt, endsAt, reason · Holiday: hospitalId, date                                                   |
| BookingPolicy                     | hospitalId, horizonDays, cancelCutoffMinutes, holdMinutes                                                        |
| Patient                           | hospitalId, fullName, phoneE164 (unique per hospital), email?, dob?, preferredChannel, locale, hospitalPatientId |
| Appointment                       | hospitalId, doctorId, patientId, startsAt, endsAt (timestamptz), status, channel, holdExpiresAt?, idempotencyKey |
| AppointmentEvent                  | appointmentId, fromStatus, toStatus, actorType, actorId, at                                                      |
| Conversation / Message            | hospitalId, patientId?, channel, state (`AI`/`HUMAN`/`CLOSED`), assignedUserId? · role, content, toolCalls       |
| OutboxEvent · NotificationLog     | type, payload, processedAt · channel, template, status, providerId                                               |
| AuditLog · RefreshToken · OtpCode | Built in Phase 1 (see below)                                                                                     |

**Built so far (migration `init_tenancy_auth`):** Hospital, User, Membership, Patient, UserToken (password reset / email verification), OtpCode, RefreshToken, AuditLog. Department and Doctor arrive in Phase 2, and Appointment in Phase 3, each in its own migration.

- `RefreshToken`: `familyId` groups a login's rotations. `subject` is `STAFF` or `PATIENT`, and a CHECK constraint requires exactly one of `userId`/`patientId`, matching `subject`.
- Hand-written CHECK constraints: lowercase `users.email`, E.164 `patients.phone_e164` and `otp_codes.phone_e164`.
- Tokens, OTP codes, and refresh tokens are stored only as SHA-256 hashes. OTP hashes are bound to hospital + phone.
- `Patient.fullName` is nullable: OTP login creates the patient, and the name is collected before the first booking.

Statuses: `HELD → PENDING → CONFIRMED → COMPLETED | NO_SHOW`, and `CANCELLED` from any active state. The active statuses (`HELD`, `PENDING`, `CONFIRMED`) are covered by the exclusion constraint:
`EXCLUDE USING gist (doctor_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status IN ('HELD','PENDING','CONFIRMED'))`

## Routing Model

| Path (under `/[locale]`)                                              | Screen                                 | Auth                         |
| --------------------------------------------------------------------- | -------------------------------------- | ---------------------------- |
| `/`                                                                   | Placeholder platform landing (Phase 0) | public                       |
| `/h/[slug]`                                                           | Hospital booking page                  | public                       |
| `/h/[slug]/chat`                                                      | AI chat                                | public; OTP before booking   |
| `/h/[slug]/book`                                                      | Manual booking                         | public; OTP before booking   |
| `/verify`                                                             | Patient OTP                            | public                       |
| `/me/appointments`                                                    | My appointments                        | patient                      |
| `/login`, `/reset-password`                                           | Staff auth                             | public                       |
| `/dashboard`                                                          | Redirects by role                      | staff                        |
| `/dashboard/admin/{departments,doctors,policies,hours,staff,reports}` | Admin                                  | HOSPITAL_ADMIN               |
| `/dashboard/reception/{appointments,patients,inbox}`                  | Reception                              | RECEPTIONIST, HOSPITAL_ADMIN |
| `/dashboard/doctor/{schedule,availability,requests}`                  | Doctor                                 | DOCTOR                       |
| `/platform/*`                                                         | Super admin                            | SUPER_ADMIN                  |
| `*`                                                                   | NotFound                               |                              |

Built API routes:

| Route                                                                                             | Auth                                   |
| ------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `GET /health/live`, `GET /health/ready`                                                           | public                                 |
| `POST /auth/login`, `/auth/refresh`, `/auth/logout`                                               | public (refresh/logout use the cookie) |
| `GET /auth/me`, `POST /auth/email/verification`                                                   | staff                                  |
| `POST /auth/password/forgot`, `/auth/password/reset`, `/auth/email/verify`                        | public (token in body)                 |
| `POST /auth/patient/otp`, `/auth/patient/verify`, `/auth/patient/refresh`, `/auth/patient/logout` | public                                 |
| `GET /auth/patient/me`                                                                            | patient                                |
| `GET /public/hospitals/:slug`                                                                     | public (public fields only)            |
| `GET /hospitals/:hospitalId`                                                                      | tenant member or tenant patient        |
| `GET /hospitals/:hospitalId/members`                                                              | HOSPITAL_ADMIN (+ super admin)         |

Planned: `/api/v1/{auth,hospitals,departments,doctors,availability,appointments,patients,conversations,reports}`, `/api/v1/agent/chat` (SSE), `/webhooks/{whatsapp,vapi}`.

## Internationalization Model

- Locales: `en` (default and fallback), `rw`, `fr`. Detection order: URL prefix, then saved choice, then `Accept-Language`.
- Every message file has identical keys. Notification templates and agent system prompts exist per locale.
- `rw` and `fr` are drafts until a native speaker reviews them.

## Auth Model

- **Staff:** email + password (Argon2id via `@node-rs/argon2`). Unknown emails are verified against a dummy hash, so timing doesn't reveal accounts. Email verification and password reset use single-use links (24 h / 30 min). A reset revokes every session.
- **Patients:** phone OTP per hospital (6 digits, 5 minutes, at most 5 attempts, a new code invalidates the old one). The first successful verify creates the patient.
- **Access token:** HS256 JWT, 15 min, sent as `Authorization: Bearer`. Claims are `{typ:'staff', sub, sa}` or `{typ:'patient', sub, hid}`. Roles are **not** in the token: they're looked up per request, so a removed membership loses access immediately.
- **Refresh token:** random 256-bit value in an httpOnly, SameSite=Lax cookie (`ma_rt`, path `/api/v1/auth`; patients use `ma_prt`, path `/api/v1/auth/patient`). It rotates on every refresh. Reusing a rotated token revokes the whole family and is audited.
- **Middleware chain:** `authenticate` sets `req.auth`. `tenant` resolves `:hospitalId` into `req.tenant` (staff need an active membership, super admins pass, patients must match `hid`). Unknown, malformed, and foreign ids all get the same 403 `FORBIDDEN_TENANT`. `requireRole(...)` checks the role inside the tenant (`FORBIDDEN_ROLE`).
- **Tenant isolation is enforced in three layers:** the tenant middleware, repositories that take `hospitalId` from `req.tenant` only (never from the body), and `test/tenancy.test.ts`, the cross-tenant matrix every tenant-scoped module must extend. Postgres RLS was considered and deferred (decision in `progress-tracker.md`).
- **Rate limits** (Redis fixed window, fails open if Redis is down): login 10/15 min per IP+email and 50/15 min per IP; OTP requests 3/10 min per hospital+phone and 20/h per IP; OTP verify 10/10 min; forgot-password 5/h.
- **Messaging:** SMS and email go through the `SmsSender` / `Mailer` interfaces. Until Phase 5 they are dev log senders (message bodies are logged only outside production). Templates are per locale in `modules/auth/templates.ts`.

## External Services

- Groq (LLM), Resend (email), WhatsApp Cloud API (Phase 8), Vapi (Phase 9), SMS provider (Phase 5), Sentry, tracing. All are pending account setup.

## Invariants

1. **PostgreSQL decides booking success.** Overlaps are blocked by the exclusion constraint, and all slot writes run in transactions. No availability check in app code replaces this.
2. **The LLM never touches the database.** It calls only the tools in `agent/tools/`, which call services. Tool identity comes from the session.
3. **No booking without a valid, unexpired hold owned by the patient plus explicit confirmation.** This is enforced in `appointments.service`, not in a prompt.
4. **Every tenant-owned query is scoped by `hospitalId`.** A cross-tenant test exists for every module.
5. **The agent gives no diagnosis, prescription, or treatment advice.** Emergency language always produces emergency guidance and a handoff.
6. **Notifications never run inside a booking transaction.** They go through the outbox, a worker, then the provider.
7. **All timestamps are `timestamptz` in UTC** and are displayed in the hospital timezone.
8. **No hardcoded user-facing text.** It lives in next-intl keys and per-locale templates.
9. **No medical records in the MVP.** Patient data is limited to the fields in the Data Model.
10. **Applied migrations are never edited.** Schema changes are new migrations, and this file is updated first.
