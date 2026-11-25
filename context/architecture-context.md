# Architecture Context

## Stack

| Layer         | Technology                                                                                                                                                   | Role                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Monorepo      | pnpm 12 workspaces + Turborepo 2                                                                                                                             | One repo for web, api, and shared packages                                             |
| Language      | TypeScript ~6.0 (pinned: typescript-eslint doesn't support TS 7 yet)                                                                                         | Strict everywhere                                                                      |
| Frontend      | Next.js 16 (App Router) + React 19                                                                                                                           | Patient pages, chat UI, staff dashboards                                               |
| Styling       | Tailwind CSS v4 + shadcn/ui (Radix) primitives                                                                                                               | Tokens in `apps/web/src/styles/globals.css`                                            |
| i18n          | next-intl 4                                                                                                                                                  | `en` / `rw` / `fr`, locale-prefixed routes (`/en/...`), locale proxy in `src/proxy.ts` |
| Icons         | lucide-react                                                                                                                                                 |                                                                                        |
| API           | Node 22 + Express 5 (REST, `/api/v1`), pino logging, tsx (dev), tsup (build)                                                                                 | Auth, business logic, booking, permissions                                             |
| Validation    | Zod (`packages/shared`)                                                                                                                                      | One schema set for web forms, API, and agent tools                                     |
| Database      | PostgreSQL 17 (`[Neon or Supabase — pending]`) + Prisma 7 (`prisma-client` generator + `@prisma/adapter-pg`)                                                 | Source of truth; raw SQL for constraints                                               |
| Queue / cache | Redis + BullMQ                                                                                                                                               | Notifications, reminders, hold cleanup                                                 |
| AI agent      | LangGraph.js + LangChain.js; Groq `openai/gpt-oss-120b` first, Claude `claude-haiku-5-5` (`@langchain/anthropic`) when Groq is rate-limited or failing       | Tool-calling scheduling agent                                                          |
| Agent tracing | Langfuse (`@langfuse/langchain` + `@langfuse/otel` on an OpenTelemetry 2.x tracer); on when both keys are set; emails and phone numbers masked before export | Traces per turn, a session per conversation                                            |
| Voice         | Vapi (TTS provider inside Vapi, ElevenLabs optional)                                                                                                         | Phone booking, Phase 9                                                                 |
| Messaging     | Email (Nodemailer over any SMTP; Mailpit locally) · WhatsApp Cloud API (Graph v27.0; built, verified with fakes)                                             |                                                                                        |
| Testing       | Vitest 5 · Supertest · Playwright                                                                                                                            |
| Linting       | ESLint 9 flat config (pinned: Next's plugins don't support ESLint 10 yet) + Prettier                                                                         | Shared in `packages/config/eslint/`                                                    | Unit, API/integration, E2E |
| Errors        | Sentry                                                                                                                                                       | web + api                                                                              |
| Runtime       | Docker / Docker Compose                                                                                                                                      | Local Postgres + Redis; deploy images                                                  |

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
│       │   ├── (public)/        / (placeholder landing), /h/[slug] (hospital page), /h/[slug]/book (manual booking),
│       │   │                    /h/[slug]/appointments (patient: my appointments); /h/[slug]/chat (Phase 6)
│       │   ├── (auth)/          /login, /forgot-password, /reset-password, /verify-email, /accept-invitation
│       │   └── (dashboard)/     /dashboard/admin|reception|doctor, /platform
│       ├── features/<feature>/  auth, dashboard, hospital, departments, doctors, schedule, staff, appointments (shared
│       │                        staff/patient hooks + board + dialogs), booking (public flow), patient-session, patients,
│       │                        reception, chat, inbox (built) — UI + api.ts hooks
│       ├── components/ui/       primitives: Button, Input/Textarea/Select/Checkbox, Field, Card, Badge, Alert, Dialog, Table, Spinner
│       ├── components/layout/   AppShell (sidebar + topbar), AuthLayout, PublicHeader
│       ├── components/providers/ StaffProviders (QueryClient + AuthProvider), PatientProviders (QueryClient + PatientSessionProvider)
│       ├── components/common/   PageHeader, States (Loading/Error/Empty), StaffStatusBadge, StatusBadge, SlotPicker,
│       │                        ConfirmBookingCard, LocaleSwitcher, useErrorMessage, useFieldError, useNow, useSecondsLeft
│       ├── lib/                 api/client.ts (fetch + silent refresh, staff/patient realms), api/query-client.ts,
│       │                        api/public-hospital.ts (server-side profile read), time.ts (hospital tz ↔ UTC, local days),
│       │                        format.ts, cn()
│       ├── i18n/                routing.ts, request.ts, navigation.ts, messages.test.ts
│       └── styles/globals.css   Tailwind @theme tokens
└── api/                         Express API
    ├── evals/                   agent conversation cases (*.eval.ts)
    ├── test/                    integration tests against the real `mediagent_test` database (setup/ creates + migrates it)
    └── src/
        ├── server.ts            composition root: creates infra, wires deps, listens, starts workers when RUN_WORKERS=true
        ├── worker.ts            standalone worker process (same jobs, for API processes run with RUN_WORKERS=false)
        ├── app.ts               createApp(deps): middleware + routers, no I/O
        ├── routes.ts            mounts every module router under /api/v1
        ├── config/env.ts        Zod-validated env
        ├── infra/               external systems (llm.ts also has the Groq rate-limit retry; tracing.ts = Langfuse): database.ts, redis.ts, redis-rate-limiter.ts, messaging.ts (Mailer
        │                        interface, DeliveryError, log mailer), smtp-mailer.ts (Nodemailer), mailer.ts (picks
        │                        SMTP or log from env), queues.ts (BullMQ producers implementing the NotificationQueue port),
        │                        llm.ts (ChatGroq, or null when no key), checkpointer.ts (LangGraph PostgresSaver, schema `langgraph`)
        ├── middleware/          authenticate, tenant, guards (requireStaff/Patient/SuperAdmin, requireRole), rate-limit, error-handler, not-found
        ├── modules/<module>/    routes.ts, controller.ts, service.ts, repo.ts
        │                        health, audit, auth, hospitals, staff, departments, doctors, availability, appointments,
        │                        patients, public-booking, notifications, conversations (service, repo, staff inbox routes + SSE, events.ts = live-change bus port) (built);
        │                        reports (built: one admin report per period; repo = scoped aggregate queries, service = definitions + capacity via the availability engine)
        │                        notifications/: events.ts (outbox writes), planner.ts (pure: event → messages + reminders,
        │                        relevance at send time), templates.ts (en/rw/fr), relay / delivery / dispatch services,
        │                        queue.ts (port), plus the staff log routes
        ├── agent/               graph.ts (LangGraph: guardrails → model ⇄ tools loop → reply checks; one thread per
        │                        conversation), services.ts (the booking services the tools call), tools/ (one tool per
        │                        file + context.ts: AgentSession, defineTool, approval rule, 24-hour local times),
        │                        prompts/ (system prompt builder + en/rw/fr packs of fixed texts), guardrails/ (emergency,
        │                        medical-advice reminder, medicine/dose reply check, false "booked" claim check)
        ├── channels/            web.ts (web chat: start, history, SSE turn, live SSE stream), whatsapp.ts (Cloud API webhook + answer loop + outbound for staff lines), voice.ts (Vapi server messages + custom-LLM endpoint), handover.ts (hand-back transcript) (built)
        ├── jobs/                workers.ts (BullMQ workers + repeatable schedulers), background.ts (wires the pipeline),
        │                        expire-holds.ts (run by the maintenance sweep)
        ├── types/               auth.ts (AuthContext, TenantContext), express.d.ts (req.auth, req.tenant)
        └── lib/                 pure helpers: errors, logger, timeout, clock, crypto, password, jwt, rate-limiter, mask, time (hospital tz), db-errors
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
- `jobs/` runs outside the request cycle (in the API process or `worker.ts`). Requests only write outbox rows and fire a best-effort signal; they never wait on Redis or a provider.
- `packages/shared` contains pure TypeScript and Zod only. No Node or React imports.
- `source-material/` is read-only and is never imported.

## Data Model

| Entity                            | Key fields / notes                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hospital                          | id, slug, name, address, contacts, timezone (`Africa/Kigali`), defaultLocale, whatsappPhoneNumberId? (unique; Meta's id of the hospital's own number), plan                                                                                                                                                                                          |
| User                              | id, email, phone, passwordHash (staff), locale                                                                                                                                                                                                                                                                                                       |
| Membership                        | userId, hospitalId, role (`HOSPITAL_ADMIN`/`RECEPTIONIST`/`DOCTOR`); Super Admin is a flag on User                                                                                                                                                                                                                                                   |
| Department                        | hospitalId, name (i18n), description, serviceKeywords[]                                                                                                                                                                                                                                                                                              |
| Doctor                            | hospitalId, userId, departmentId, title, slotMinutes, maxDailyBookings, minNoticeMinutes, requiresApproval                                                                                                                                                                                                                                           |
| WorkingHours                      | doctorId, weekday, start, end (local time) · Break: doctorId, weekday, start, end                                                                                                                                                                                                                                                                    |
| TimeBlock                         | doctorId, startsAt, endsAt, reason · Holiday: hospitalId, date                                                                                                                                                                                                                                                                                       |
| BookingPolicy                     | hospitalId, horizonDays, cancelCutoffMinutes, holdMinutes                                                                                                                                                                                                                                                                                            |
| Patient                           | hospitalId, fullName, email? (lowercase, unique per hospital), phoneE164? (shareable), dob?, locale, hospitalPatientId, preferredChannel (`WHATSAPP` once they write on WhatsApp), whatsappOptInAt?                                                                                                                                                  |
| Appointment                       | hospitalId, doctorId, patientId, startsAt, endsAt (timestamptz), status, channel, holdExpiresAt?, idempotencyKey                                                                                                                                                                                                                                     |
| AppointmentEvent                  | appointmentId, fromStatus, toStatus, actorType, actorId, at                                                                                                                                                                                                                                                                                          |
| Conversation / Message            | hospitalId, patientId? (set once the visitor verifies), channel (`WEB`/`WHATSAPP`/`VOICE`), state (`AI`/`HUMAN`/`CLOSED`), locale, visitorTokenHash?, assignedUserId?, handoffReason?, lastMessageAt, turnLockedUntil? · hospitalId, conversationId, role (`PATIENT`/`ASSISTANT`/`STAFF`/`SYSTEM`), content (never blank), toolCalls?, authorUserId? |
| OutboxEvent · Notification        | type, payload, attempts, processedAt · kind, status, dedupeKey, scheduledFor, channel, masked recipient, attempts                                                                                                                                                                                                                                    |
| AuditLog · RefreshToken · OtpCode | Built in Phase 1 (see below)                                                                                                                                                                                                                                                                                                                         |

**Built so far:** migration `init_tenancy_auth` (Phase 1): Hospital, User, Membership, Patient, UserToken, OtpCode, RefreshToken, AuditLog. Migration `hospital_configuration` (Phase 2): Department, Doctor, WorkingHours, ScheduleBreak, TimeBlock, Holiday, OperatingHours, BookingPolicy, plus the `INVITATION` token type. Migration `appointments` (Phase 3): Appointment, AppointmentEvent, the `btree_gist` extension, and the exclusion constraint. Migration `notifications` (Phase 5): OutboxEvent, Notification (the notification log), `NotificationKind` and `NotificationStatus` enums. Migration `conversations` (Phase 6): Conversation, Message (composite FKs to patients and conversations, so no row can mix hospitals). LangGraph's checkpointer keeps the agent's working state in its own schema `langgraph` (created by `PostgresSaver.setup()` under an advisory lock, not by Prisma); thread id = `Conversation.id`. Migration `conversation_turn_lock` (Phase 6): `conversations.turn_locked_until`. Migration `conversation_review` (Phase 7): `conversations.review_flag / reviewed_at / reviewed_by_user_id` (AI monitoring) and `messages.event` (the guardrail on an ASSISTANT line, the event of a SYSTEM line; CHECK: SYSTEM lines always have one). Migration `whatsapp_channel` (Phase 8): `hospitals.whatsapp_phone_number_id` (unique), `patients.whatsapp_opt_in_at`, `conversations.contact_phone` (E.164 CHECK) + `last_patient_message_at` (backfilled), a partial unique index (one open WhatsApp conversation per hospital + number), `messages.external_id` (unique) + `delivery_error`. Migration `whatsapp_user_ids` (Phase 8): `conversations.contact_user_id` (BSUID; CHECK: a WhatsApp conversation has a number or a BSUID; partial unique index per hospital + BSUID while open), `patients.whatsapp_user_id` (+ index), table `whatsapp_failed_statuses` (failures for ids not stored yet), index on `notifications.provider_message_id`. Migration `voice_channel` (Phase 9): `hospitals.vapi_phone_number_id` (unique) + `voice_transfer_number` (E.164 CHECK), `conversations.external_call_id` (unique; Vapi call id).

- **Phase 2 conventions:** times of day are minutes since local midnight (0–1440) in the hospital timezone, and weekdays are ISO (1 = Monday … 7 = Sunday). Several working ranges per day are allowed. A missing `BookingPolicy` row means the defaults (30 days / 120 min / 5 min).
- **Composite foreign keys** `(doctor_id, hospital_id)` → `doctors(id, hospital_id)` on working_hours, schedule_breaks, and time_blocks, and `(department_id, hospital_id)` on doctors. The database itself refuses a row that mixes hospitals.
- CHECK constraints: weekday 1–7, minute ranges with start < end, time block start < end, doctor slot 5–240 min, policy bounds.
- A doctor profile is separate from the membership role: any staff member can have one (e.g. an admin who also sees patients). Doctor "self" means `doctor.userId === actor`.
- **Appointments (Phase 3):**
  - `appointments_no_overlap` is `EXCLUDE USING gist (doctor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE status IN (HELD, PENDING, CONFIRMED)`. Half-open ranges, so back-to-back slots are allowed.
  - Other CHECKs: `starts_at < ends_at`, and `(status = HELD) = (hold_expires_at IS NOT NULL)`.
  - Composite foreign keys `(doctor_id, hospital_id)` and `(patient_id, hospital_id)`. `(hospital_id, idempotency_key)` is unique, and `rescheduled_from_id` links a rescheduled booking to its predecessor.
  - `AppointmentEvent` is the append-only status history.
- **Holds:** a hold is a HELD row with `hold_expires_at` (policy `holdMinutes`, default 5). Expired holds count as free everywhere. A new hold deletes the doctor's overlapping expired holds first, and the maintenance sweep (BullMQ, every 60 s) deletes the rest. Releasing or expiring a hold **deletes** it, because holds aren't appointments. Each patient keeps at most one hold per hospital: a new hold replaces the old one.
- **Booking writes** run in a transaction that takes `pg_advisory_xact_lock(hash('doctor:<id>'))`, re-computes availability inside the lock (`findSlot`), then inserts. The lock makes the daily-cap check atomic. The exclusion constraint enforces overlap regardless. Postgres `23P01` (surfaced by Prisma as P2039) → 409 `SLOT_UNAVAILABLE`.
- **Availability engine** (`modules/availability/engine.ts`, pure): working hours − breaks − time blocks − holidays − active appointments, slots aligned to each range start, `minNoticeMinutes`, `horizonDays`, and `maxDailyBookings` counted per **local** day. Local minutes are converted per date with `@date-fns/tz` (DST-safe).

- `RefreshToken`: `familyId` groups a login's rotations. `subject` is `STAFF` or `PATIENT`, and a CHECK constraint requires exactly one of `userId`/`patientId`, matching `subject`.
- Hand-written CHECK constraints: lowercase `users.email` and `patients.email`, E.164 `patients.phone_e164` (optional).
- Tokens, OTP codes, and refresh tokens are stored only as SHA-256 hashes. OTP hashes are bound to hospital + email.
- `Patient.fullName` is nullable: email-code login creates the patient, and the name is collected before the first booking.
- **Patients are keyed by email** (unique per hospital, lowercase). Phone is an optional contact field and may be shared (families). Reception can register a patient with only a phone; such a patient can be booked but gets no messages (notifications are SKIPPED with `NO_EMAIL`). Migration `email_only_patients` (2026-11-23) made this switch.

Statuses: `HELD → PENDING → CONFIRMED → COMPLETED | NO_SHOW`, and `CANCELLED` from any active state. The active statuses (`HELD`, `PENDING`, `CONFIRMED`) are covered by the exclusion constraint:
`EXCLUDE USING gist (doctor_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status IN ('HELD','PENDING','CONFIRMED'))`

## Routing Model

| Path (under `/[locale]`)                                                                                                            | Screen                                 | Auth                         |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------- |
| `/`                                                                                                                                 | Placeholder platform landing (Phase 0) | public                       |
| `/h/[slug]`                                                                                                                         | Hospital booking page                  | public                       |
| `/h/[slug]/chat`                                                                                                                    | AI chat                                | public; code before booking  |
| `/h/[slug]/book`                                                                                                                    | Manual booking (email code inline)     | public; code before the hold |
| `/h/[slug]/appointments`                                                                                                            | My appointments (email sign-in inline) | patient (of that hospital)   |
| `/login`, `/forgot-password`, `/reset-password`, `/verify-email`, `/accept-invitation`                                              | Staff auth                             | public                       |
| `/dashboard`                                                                                                                        | Redirects by role                      | staff                        |
| `/dashboard/admin` (overview), `/dashboard/admin/{reports,hospital,departments,doctors,doctors/[doctorId],staff,holidays,policies}` | Admin                                  | HOSPITAL_ADMIN               |
| `/dashboard/reception` (day board), `/dashboard/reception/{inbox,book,patients,notifications}` (built)                              | Reception                              | RECEPTIONIST, HOSPITAL_ADMIN |
| `/dashboard/doctor` (my schedule: requests + day board), `/dashboard/doctor/availability` (built)                                   | Doctor                                 | DOCTOR                       |
| `/platform/*`                                                                                                                       | Super admin                            | SUPER_ADMIN                  |
| `*`                                                                                                                                 | NotFound                               |                              |

Built API routes:

| Route                                                                                              | Auth                                                                                                                         |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`, `GET /health/ready`                                                            | public                                                                                                                       |
| `POST /auth/login`, `/auth/refresh`, `/auth/logout`                                                | public (refresh/logout use the cookie)                                                                                       |
| `GET /auth/me`, `POST /auth/email/verification`                                                    | staff                                                                                                                        |
| `POST /auth/password/forgot`, `/auth/password/reset`, `/auth/email/verify`                         | public (token in body)                                                                                                       |
| `POST /auth/patient/otp`, `/auth/patient/verify`, `/auth/patient/refresh`, `/auth/patient/logout`  | public                                                                                                                       |
| `GET /auth/patient/me`                                                                             | patient                                                                                                                      |
| `GET /public/hospitals/:slug`                                                                      | public (public fields only, including `id`)                                                                                  |
| `GET /public/hospitals/:slug/directory`, `GET /public/hospitals/:slug/availability`                | public, rate-limited (300 / 5 min per IP): active departments + listed doctors; free slots for listed doctors only           |
| `GET /hospitals/:id/patients?q=`, `GET /patients/:patientId`                                       | staff (search by name, phone digits, hospital patient id, or email)                                                          |
| `POST /hospitals/:id/patients`, `PATCH /patients/:patientId`                                       | reception, admin (409 `PATIENT_EXISTS` / `HOSPITAL_PATIENT_ID_TAKEN` with the existing patient id)                           |
| `GET /hospitals/:id/notifications?status=&appointmentId=`, `POST /notifications/:nid/retry`        | reception, admin: the notification log (masked recipients, no message text); retry only FAILED (409 `INVALID_TRANSITION`)    |
| `GET /hospitals/:hospitalId`                                                                       | tenant member or tenant patient                                                                                              |
| `PATCH /hospitals/:hospitalId`                                                                     | admin                                                                                                                        |
| `GET`/`PUT /hospitals/:id/operating-hours`, `GET`/`PUT /booking-policy`                            | GET staff · PUT admin                                                                                                        |
| `GET`/`POST /hospitals/:id/holidays`, `DELETE /holidays/:holidayId`                                | GET staff · writes admin                                                                                                     |
| `GET`/`POST /hospitals/:id/departments`, `PATCH /departments/:departmentId`                        | GET staff · writes admin                                                                                                     |
| `GET`/`POST /hospitals/:id/doctors`, `GET /doctors/me`, `GET`/`PATCH /doctors/:doctorId`           | GET staff · writes admin                                                                                                     |
| `GET`/`PUT /hospitals/:id/doctors/:doctorId/schedule`                                              | GET staff · PUT admin or the doctor themself                                                                                 |
| `GET`/`POST /doctors/:doctorId/time-blocks`, `DELETE /time-blocks/:blockId`                        | GET staff · writes admin, receptionist, or the doctor themself                                                               |
| `GET`/`POST /hospitals/:id/staff`, `PATCH /staff/:userId`, `POST /staff/:userId/resend-invitation` | admin                                                                                                                        |
| `POST /auth/invitation/accept`                                                                     | public (token in body); sets the first password and signs in                                                                 |
| `PATCH /auth/patient/me`                                                                           | patient: name, email, preferred channel, locale (name is required before confirming a booking)                               |
| `GET /hospitals/:id/availability?doctorId=…\|departmentId=…&from=&to=`                             | staff + the hospital's patients; local dates, ≤ 31 days                                                                      |
| `GET /hospitals/:id/appointments`                                                                  | patients: own · doctors: own · reception/admin: all (filters: from, to, doctorId, patientId, status; HELD hidden by default) |
| `POST /hospitals/:id/appointments/holds`                                                           | staff (with `patientId`) or patient (from session); `Idempotency-Key` header supported                                       |
| `GET /appointments/:id`, `POST /:id/confirm`, `DELETE /:id/hold`, `POST /:id/cancel`               | owner patient or staff; patients respect the cancellation cutoff                                                             |
| `POST /appointments/:id/reschedule`                                                                | owner patient or staff; atomic; `Idempotency-Key` supported                                                                  |
| `PATCH /appointments/:id/status`                                                                   | staff: approve (PENDING→CONFIRMED), reject, COMPLETED/NO_SHOW after start; doctors only their own                            |

Nested resource ids from another hospital return **404** (they're looked up with `where: { id, hospitalId }`). A foreign `:hospitalId` returns 403.

**Web chat** (public, no staff auth; `channels/web.ts`), under `/api/v1/public/hospitals/:slug/chat`:

| Route                                                | Who / notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /conversations` `{ locale }`                   | anyone; 503 `AGENT_UNAVAILABLE` without a Groq key. Returns the conversation and a **visitor token** (shown once; only its SHA-256 is stored). A patient access token in `Authorization` links the conversation at once                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /conversations/:id/messages`                    | holder of `x-visitor-token` for this hospital                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /conversations/:id/messages` `{ text ≤ 1000 }` | holder of `x-visitor-token`; answers with **server-sent events** `accepted` → `progress` (tool name) → `reply` (message, conversation, ui: slots / hold / booked / needsVerification / handoff, emergency) → `done`, or `waiting` when a receptionist has taken over, or `error`. A patient token links an unlinked conversation; a different patient gets 403 `CONVERSATION_OWNED`; the agent treats the visitor as verified only when the token's patient is the conversation's patient. One turn at a time (`turnLockedUntil`, 409 `TURN_IN_PROGRESS`). Rate limits: 10 starts / 10 min / IP, 40 messages / 10 min / IP, 20 / 10 min / conversation |

Replies are sent whole, not token by token, so the reply checks run before the patient sees anything.

| `GET /conversations/:id/events` | holder of `x-visitor-token`; **live** server-sent events: `ready`, then `message` (any new line, incl. reception's — no staff details) and `conversation` (state). Closes after 10 min or when the conversation closes; the browser reconnects and re-reads the history. 60 opens / 10 min / IP |

**Reception inbox** (`modules/conversations/routes.ts`), under `/api/v1/hospitals/:id/conversations`, RECEPTIONIST and HOSPITAL_ADMIN (super admins too):

| Route                                          | Notes                                                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /?view=attention\|recent\|review\|closed` | ≤ 100. attention = HUMAN, or AI with a handoff reason (emergencies first); recent = not closed; review = flagged and not reviewed              |
| `GET /events`                                  | live SSE for the hospital: `ready`, `message` (with tool calls), `conversation`. Closes after 10 min so access is re-checked on reconnect      |
| `GET /:cid`                                    | conversation + latest 200 messages with tool calls, guardrail/event codes and staff authors                                                    |
| `POST /:cid/takeover`                          | AI → HUMAN, assigned to the caller (compare-and-set; 409 `CONVERSATION_ASSIGNED` if a colleague has it; repeat by the same person is harmless) |
| `POST /:cid/handback`                          | HUMAN → AI by any desk member; clears the handoff reason (409 `NOT_TAKEN_OVER` otherwise)                                                      |
| `POST /:cid/close`                             | → CLOSED                                                                                                                                       |
| `POST /:cid/messages` `{ text }`               | STAFF line; only while HUMAN and by the assigned person                                                                                        |
| `POST /:cid/review`                            | marks the review flag reviewed (409 `NOTHING_TO_REVIEW`)                                                                                       |
| `POST /:cid/patient` `{ patientId }`           | links the chat to the patient reception confirmed (see WhatsApp rules)                                                                         |

Take over, hand back and close write a SYSTEM line (`STAFF_JOINED`, `STAFF_LEFT`, `CLOSED`) and an audit entry (`conversation.takeover|handback|close|reviewed`). After an AI turn, a guardrail result (`EMERGENCY`, `UNSAFE_REPLY_REPLACED`, `BOOKING_CLAIM_REPLACED`, `TURN_FAILED`) is stored on the reply and flags the conversation for review. On the first patient message after a hand-back, the web channel builds a transcript of what the patient and reception said since the assistant's last reply; the agent keeps it in its graph state (`handover`) and adds it to the system prompt (server-written, so never in the patient's turn).

**Live changes:** the conversations service publishes `{ kind: message|conversation, hospitalId, conversationId, messageId? }` after each commit to a `ConversationEvents` bus (`modules/conversations/events.ts`). `server.ts` uses `infra/redis-conversation-events.ts` (local listeners at once + Redis pub/sub channel `mediagent:conversation-changes` for other processes, so one process works with Redis down); tests use the in-process bus. Streams carry ids only through the bus and read what each audience may see.

**WhatsApp webhook** (`channels/whatsapp.ts`), `/api/v1/webhooks/whatsapp` (read as raw bytes before the JSON parser, ≤ 3 MB):

| Route  | Notes                                                                                                                                                                                                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | Meta's verification: `hub.mode=subscribe` + `hub.verify_token` = `WHATSAPP_VERIFY_TOKEN` → the `hub.challenge` text; 404 without a verify token                                                                                                                                                                                          |
| `POST` | `X-Hub-Signature-256` = HMAC-SHA256 of the raw body with `WHATSAPP_APP_SECRET` (401 otherwise; 404 without a secret). Messages are stored before the 200 (a failure answers 500 and Meta retries); answers run after it. Routed by `metadata.phone_number_id` → hospital (unknown numbers ignored). Failed `statuses` mark the sent line |

**WhatsApp rules:** the sender's number is the identity (decided 2026-11-24): one patient with that phone at the hospital → them (opt-in recorded, notifications switch to WhatsApp); none → a new patient record keyed by the number (`patient.created_from_whatsapp` audit); several → no patient, handoff `IDENTITY_UNCLEAR`. One open conversation per number per hospital (partial unique index); every inbound `wamid` stored once (`messages.external_id` unique). Answers: one turn at a time (`turnLockedUntil`); lines that arrive during a turn are answered together in the next round (≤ 3 rounds); a 60 s sweep in the API process answers conversations a stopped process left unanswered (patient wrote last, quiet ≥ 20 s). Photos/voice notes are stored as `[image]`/`[audio]` and answered with a fixed text-only note; free times are appended to a reply that doesn't show them; replies over 4,096 characters are split. Staff replies and join/leave/close notes go out through the `OutboundDelivery` port; staff replies more than 24 h after the patient's last message → 409 `WHATSAPP_WINDOW_CLOSED`, notes outside the window are skipped; send failures are stored on the line (`messages.delivery_error`). Senders with a WhatsApp username may arrive without a number, only with a BSUID (`from_user_id` / `contacts[].user_id`): the conversation is keyed by it, replies go to it (`recipient` instead of `to`), and since there is no number to identify them they are a patient only if reception linked that BSUID before (else handoff `IDENTITY_UNCLEAR`; never auto-created). A sender showing both teaches the patient record their BSUID. `system` messages (`user_changed_number` / `user_changed_user_id`) remap the old BSUID to the new one. Reception confirms who is writing and links the chat: `POST /hospitals/:id/conversations/:cid/patient { patientId }` (desk roles; same-hospital patient; clears `IDENTITY_UNCLEAR`; on WhatsApp records the opt-in, preferred channel and the BSUID when there is no number; audited `conversation.patient_linked`). Failed `statuses` go to the chat line, else the WhatsApp notification (→ FAILED), else wait in `whatsapp_failed_statuses` until the id is stored (pruned after a day by the sweep). The tool refusal `VERIFICATION_REQUIRED` is worded per channel (WhatsApp: reception will confirm; no email or code). Notifications: approved template per kind (plus variants `mediagent_booking_cancelled_by_hospital` and `mediagent_booking_rescheduled_pending`; to the number, else the linked BSUID) (`modules/notifications/whatsapp-templates.ts`, body `{{1}}` hospital, `{{2}}` doctor, `{{3}}` when; languages `en`, `fr`, `rw_RW`) when the patient prefers WhatsApp, opted in, and the hospital has a number; otherwise email; WhatsApp also when it is the only way. Drafts to submit: `docs/whatsapp-templates.md`.

**Voice (Vapi)** (`channels/voice.ts`; see `docs/voice-setup.md`), JSON up to 2 MB:

| Route                                                    | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /webhooks/vapi`                                    | Vapi server messages; `X-Vapi-Secret` or `Authorization: Bearer` = `VAPI_WEBHOOK_SECRET` (401 otherwise; 404 when unset). `assistant-request` → hospital by `call.phoneNumberId`, a VOICE conversation per `call.id` (caller ID in `contactPhone`), and a transient assistant: greeting, `custom-llm` model at the per-call URL, `transferCall` tool when the hospital has a transfer number, voice + transcriber from env (default `openai`/`alloy`, `deepgram`/`nova-3`/`multi`). `status-update` ended / `end-of-call-report` → CALL_ENDED line + CLOSED. `transfer-destination-request` → the hospital's number |
| `POST /voice/llm/:token` and `…/:token/chat/completions` | Vapi's custom LLM (OpenAI-compatible, streamed or not). `:token` = `conversationId.HMAC` (the URL is the credential; Vapi may not attach credentials to transient assistants); an `Authorization` header must match `VAPI_LLM_API_KEY` when both are set. The last user message is one agent turn (waits ≤ 25 s for the previous turn's lock); the reply is streamed as chat.completion chunks, plus a `transferCall` tool call when a person is needed and a transfer number exists                                                                                                                                |

**Voice rules (decided 2026-11-24):** the caller ID points to at most one named patient (candidate); the caller confirms by saying their full name (`confirmCallerName`, voice-only tool: every word of the recorded name, accents/case/order ignored; never reveals the name; 2 tries, then `IDENTITY_UNCLEAR`). Unconfirmed callers can hear departments and free times; personal tools return `VERIFICATION_REQUIRED` with voice wording. A person: transfer when `voiceTransferNumber` is set (emergency, `requestHuman`, Kinyarwanda, assistant off), else a callback promise and the inbox. Voice speaks English and French; Kinyarwanda (detected in the transcript) → `LANGUAGE_UNSUPPORTED` + transfer/callback without the model. Voice conversations cannot be taken over in the inbox (409 `VOICE_TAKEOVER_UNSUPPORTED`). The prompt for VOICE asks for 1–2 short sentences, one question at a time, at most 3 times, read-back before booking.

**Reports** (`modules/reports`), `GET /api/v1/hospitals/:id/reports?from=YYYY-MM-DD&to=YYYY-MM-DD`, HOSPITAL_ADMIN (super admins too): hospital-local days, inclusive; default the last 30 days; at most 366 days (400 `INVALID_RANGE` / `RANGE_TOO_LONG`). Definitions (also shown on the page):

- **Bookings:** appointments created in the period, not HELD (expired holds are deleted), by booking channel; `cancelled` = of those, cancelled since.
- **Assistant:** conversations created in the period with at least one PATIENT line. _Handed over_ = a handoff reason is set or a STAFF_JOINED line exists. _Resolved_ = otherwise, and an ASSISTANT line's tool log has a successful `confirmBooking`, `rescheduleAppointment` or `cancelAppointment`. _Other_ = the rest. Handoff reasons are the ones still set (a hand-back clears the reason, so handed-back chats count as handed over without a reason).
- **Attendance:** appointments that started in the period (and before now): COMPLETED = attended, NO_SHOW; `unmarked` = still CONFIRMED after the start. No-show rate = no-shows / (attended + no-shows).
- **Utilization:** per doctor, booked minutes (PENDING, CONFIRMED, COMPLETED, NO_SHOW starting in the period) / capacity minutes = slots `computeSlots` offers with no bookings, notice or horizon (working hours − breaks − time blocks − holidays), capped per day by `maxDailyBookings`.
- **Peaks:** booked appointments by local start hour and ISO weekday; bookings by the local hour they were made.
- **Reminders:** REMINDER_24H/1H for appointments that started in the period, by status; attendance split by whether at least one reminder was SENT.

No new tables: aggregates over appointments, conversations/messages, notifications and schedules, at request time.

## Internationalization Model

- Locales: `en` (default and fallback), `rw`, `fr`. Detection order: URL prefix, then saved choice, then `Accept-Language`.
- Every message file has identical keys. Notification templates and agent system prompts exist per locale.
- `rw` and `fr` are drafts until a native speaker reviews them.

## Auth Model

- **Staff:** email + password (Argon2id via `@node-rs/argon2`). Unknown emails are verified against a dummy hash, so timing doesn't reveal accounts. Email verification and password reset use single-use links (24 h / 30 min). A reset revokes every session.
- **Patients:** email code per hospital (6 digits by email, 5 minutes, at most 5 attempts, a new code invalidates the old one). The first successful verify creates the patient, or signs in to the record reception created with that email, and marks the email verified.
- **Access token:** HS256 JWT, 15 min, sent as `Authorization: Bearer`. Claims are `{typ:'staff', sub, sa}` or `{typ:'patient', sub, hid}`. Roles are **not** in the token: they're looked up per request, so a removed membership loses access immediately.
- **Refresh token:** random 256-bit value in an httpOnly, SameSite=Lax cookie (`ma_rt`, path `/api/v1/auth`; patients use `ma_prt`, path `/api/v1/auth/patient`). It rotates on every refresh. Reusing a rotated token revokes the whole family and is audited.
- **Middleware chain:** `authenticate` sets `req.auth`. `tenant` resolves `:hospitalId` into `req.tenant` (staff need an active membership, super admins pass, patients must match `hid`). Unknown, malformed, and foreign ids all get the same 403 `FORBIDDEN_TENANT`. `requireRole(...)` checks the role inside the tenant (`FORBIDDEN_ROLE`).
- **Tenant isolation is enforced in three layers:** the tenant middleware, repositories that take `hospitalId` from `req.tenant` only (never from the body), and `test/tenancy.test.ts`, the cross-tenant matrix every tenant-scoped module must extend. Postgres RLS was considered and deferred (decision in `progress-tracker.md`).
- **Rate limits** (Redis fixed window, fails open if Redis is down): login 10/15 min per IP+email and 50/15 min per IP; OTP requests 3/10 min per hospital+email and 20/h per IP; OTP verify 10/10 min; forgot-password 5/h.
- **Web session:** the access token lives in memory only (`lib/api/client.ts`). On a 401, the client makes one shared refresh call to `/auth/refresh` (the cookie is sent with `credentials: 'include'`) and retries once. If that fails, `AuthProvider` drops to anonymous and `RequireAuth` redirects to `/login?next=…`. `?next` only accepts `/dashboard…` paths, so it can't be used as an open redirect.
- **Patient web session:** patient pages live under `/h/[slug]` and use `PatientProviders`. `PatientSessionProvider` restores the session from the patient cookie (`/auth/patient/refresh`); a session that belongs to another hospital counts as signed out on this hospital's pages. The API client has two **realms** (`session.selectRealm('staff' | 'patient')`, chosen by each area's provider): each realm refreshes through its own endpoint, and switching realms drops the other realm's in-memory token.
- **Patient booking order:** browse publicly (directory + public availability) → pick a slot → email code if not signed in → hold → name if missing → confirm. Holds still require an identified patient (Invariant 3).
- **Current hospital:** staff with several memberships switch hospitals in the top bar. Only the chosen hospital id is kept in localStorage.
- **Messaging (email only):** everything goes through the `Mailer` interface, chosen in `infra/mailer.ts` from `EMAIL_PROVIDER` (`log` | `smtp`). `smtp` uses Nodemailer with `SMTP_HOST/PORT/SECURE/USER/PASSWORD` and `EMAIL_FROM`, so any provider works (Gmail, Brevo, Mailgun, Resend SMTP); locally Mailpit (`docker compose`) catches mail at http://localhost:8025. The log mailer writes bodies to the log outside production only. The SMTP mailer throws `DeliveryError`: permanent for a 5xx refusal or an invalid address, temporary for connection, TLS, and authentication problems (fixing the config lets queued mail go out). SMS (Pindo) was built in Phase 5 and removed on 2026-11-23 by decision. Login codes and staff emails are sent synchronously (a failure is 503 `MESSAGE_NOT_SENT`); auth templates stay in `modules/auth/templates.ts`, patient notification templates are in `modules/notifications/templates.ts`.
- **Notification pipeline (Phase 5):**
  1. A booking change writes an `outbox_events` row **in its own transaction** (`recordAppointmentEvent`) and, after commit, calls `signalOutbox()` (fire-and-forget BullMQ job, deduplicated).
  2. The relay (on signal + every 15 s) locks each event `FOR UPDATE SKIP LOCKED`, plans messages (`planner.ts`), inserts `notifications` rows (unique `dedupeKey` = appointment + kind, so relaying twice is harmless), cancels queued reminders of cancelled/replaced appointments, then enqueues one BullMQ job per message (`jobId` = notification id, delayed until `scheduledFor`).
  3. The delivery worker claims QUEUED → SENDING (compare-and-set), re-checks relevance (a message for a cancelled or already-started appointment is SKIPPED), renders in the patient's locale, and emails it. A patient without an email is SKIPPED with `lastError = NO_EMAIL` (shown as "No email" in the staff log).
  4. Temporary failures retry with capped exponential backoff (30 s doubling to 30 min, 12 attempts ≈ 3 h); permanent rejections or the last attempt mark it FAILED (and the job stays in BullMQ's failed set: the dead-letter list). Staff can retry FAILED rows.
  5. A 60 s sweep re-enqueues every due QUEUED notification and releases SENDING rows older than 5 min, so Postgres stays the source of truth: a Redis flush or an enqueue that failed while Redis was down only delays messages. Delivery is at-least-once (a worker crash right after a send can repeat it).

## External Services

- **Groq** (LLM, built): `openai/gpt-oss-120b`. The free tier allows 8,000 tokens a minute and 1,000 requests a day per model; one chat turn uses 2–3 model calls of about 2–3k tokens each, so the free tier answers roughly one patient message a minute. A paid tier is needed before the pilot.
- **Anthropic** (LLM fallback, built): `claude-haiku-5-5` (`ANTHROPIC_MODEL`; the fastest and cheapest Claude, $0.10 / $0.50 per million tokens), effort `low`, 4,096 max tokens (adaptive thinking counts toward them), no sampling parameters; server-side refusal fallbacks only for models that accept them (Opus 5/5.5, Sonnet 5.5, Fable, Mythos — not Haiku 5.5). A rejected Groq key (401/403) pauses Groq for 5 minutes. `infra/llm.ts` `createModelRouter`: a short Groq rate limit (≤ 5 s in total) is waited out; a longer one (the daily limit) or any other Groq error sends the call to Claude, and a rate-limited Groq is skipped until its reset time. History is passed to either model as plain text + tool calls (`forModel`): Claude's thinking blocks are never replayed, because the agent rebuilds its system prompt each turn and replayed blocks would fail Anthropic's conversation check. Paid per token.
- **Langfuse** (tracing, built): cloud by default (`LANGFUSE_BASE_URL`); traces contain chat text with emails and phone numbers masked.
- An SMTP provider for email (Nodemailer, built), WhatsApp Cloud API (built: `WHATSAPP_PROVIDER=log|cloud`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_GRAPH_VERSION`; Meta Business verification and a number pending), Vapi (built; `VAPI_WEBHOOK_SECRET`, `PUBLIC_API_URL`, optional `VAPI_LLM_API_KEY`, `VAPI_VOICE_*`, `VAPI_TRANSCRIBER_*`; no phone number yet), Sentry: pending.

## Invariants

1. **PostgreSQL decides booking success.** Overlaps are blocked by the exclusion constraint, and all slot writes run in transactions. No availability check in app code replaces this.
2. **The LLM never touches the database.** It calls only the tools in `agent/tools/`, which call services. Tool identity comes from the session.
3. **No booking without a valid, unexpired hold owned by the patient plus explicit confirmation.** This is enforced in `appointments.service`, not in a prompt.
4. **Every tenant-owned query is scoped by `hospitalId`.** A cross-tenant test exists for every module.
5. **The agent gives no diagnosis, prescription, or treatment advice.** Emergency language always produces emergency guidance and a handoff, without calling the model. Replies naming a medicine or dose are replaced; a reply claiming a booking while the time is only held is replaced.
6. **Notifications never run inside a booking transaction.** They go through the outbox, a worker, then the provider.
7. **All timestamps are `timestamptz` in UTC** and are displayed in the hospital timezone.
8. **No hardcoded user-facing text.** It lives in next-intl keys and per-locale templates.
9. **No medical records in the MVP.** Patient data is limited to the fields in the Data Model.
10. **Applied migrations are never edited.** Schema changes are new migrations, and this file is updated first.
