# MediAgent AI

AI-powered appointment booking and patient communication for hospitals, clinics, and independent doctors. Patients book, reschedule, and cancel appointments on the web, on WhatsApp, or by phone, in English, Kinyarwanda, or French.

> **The assistant does scheduling only.** It never diagnoses, prescribes, or gives treatment advice. Medical questions and emergency language are handed to a human receptionist, along with emergency guidance.

![MediAgent AI home page: "Hospital appointments, without the phone queue", beside a clinic's morning schedule booked by phone, front desk, WhatsApp and web chat in three languages](docs/images/home.png)

---

## Contents

- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Sample accounts](#sample-accounts)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Testing and agent evals](#testing-and-agent-evals)
- [API overview](#api-overview)
- [Plans and billing](#plans-and-billing)
- [Security and privacy](#security-and-privacy)
- [Project status](#project-status)
- [Further documentation](#further-documentation)

---

## What it does

Hospitals in Rwanda lose time and patients to phone-based scheduling: repeated calls, schedules juggled by hand, double bookings, forgotten appointments, and no one answering after hours. MediAgent AI is a multi-tenant SaaS platform where each hospital gets its own workspace.

| Who                      | What they can do                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Patient**              | Book, reschedule, or cancel through the AI chat, a manual booking form, WhatsApp, or a phone call. Verify by a one-time email code. See their appointments. |
| **Receptionist**         | Appointments board, patient register, booking on a patient's behalf, and a live conversation inbox where they can take over from the AI and hand back.      |
| **Doctor**               | Set working hours, breaks, and blocked dates. Review the daily schedule, approve or reject pending requests, mark visits completed or no-show.              |
| **Hospital admin**       | Hospital profile, departments, doctors, booking policies, operating hours and holidays, staff invitations, reports, and billing.                            |
| **Platform super admin** | Console for all hospitals and their subscriptions.                                                                                                          |

![The clinic sign-up page: the form on the right, and on the left what happens after signing up and what the 30-day trial includes](docs/images/signup.png)

**Highlights**

- **No double bookings, ever.** PostgreSQL decides: an exclusion constraint on each doctor's time ranges plus an advisory lock per doctor. Tested with 50 concurrent bookings for one slot (exactly one succeeds).
- **One booking engine for every channel.** The web form, web chat, WhatsApp, voice, and receptionist all call the same services.
- **Slot holds.** A chosen slot is held for about 5 minutes while the patient verifies and confirms.
- **Notifications** for booked, rescheduled, and cancelled appointments, plus reminders 24 hours and 1 hour before. Sent by email or as approved WhatsApp templates, through a transactional outbox, so a mail outage never fails a booking.
- **Human handoff with no dead ends.** Out-of-scope requests, low confidence, emergency language, or "I want a person" puts the conversation in the receptionist inbox.
- **Three languages** (`en`, `rw`, `fr`) across the UI, notifications, and AI replies. Mobile-first for low-end Android phones on slow networks.
- **Audit trail** for every booking change and every AI tool call.
- **Reports**: channel mix, AI resolution rate, no-shows, and doctor utilization.

---

## How it works

The AI is just one more client of the booking API, like the web form or a receptionist.

```text
Web chat ──┐
WhatsApp ──┼─► Channel adapters ─► LangGraph agent ─► Tools (Zod-validated) ─► Booking services ─► PostgreSQL
Vapi voice ┘                              │                                            ▲
                                          └──► Human handoff ◄── Receptionist inbox ───┘
```

**A booking through the assistant**

1. The patient describes what they need ("heart specialist, tomorrow morning").
2. The agent maps the request to a department using the hospital's own descriptions and lists free slots.
3. The patient picks a slot; it is **held**.
4. The patient gives a name and email address, verified with a one-time code.
5. The agent shows a summary and asks for **explicit confirmation**.
6. The appointment is committed as `CONFIRMED` (or `PENDING` if the doctor approves bookings), a confirmation is queued, and reminders are scheduled.

**Appointment lifecycle:** `HELD → PENDING → CONFIRMED → COMPLETED | NO_SHOW`, with `CANCELLED` reachable from any active state.

**Agent safety.** The graph runs input guardrails (emergency detection, out-of-scope and medical-advice checks), then a model ⇄ tools loop, then reply checks (no medicine or dose advice, no false "booked" claims). Tools receive the hospital and patient identity from the session, never from model arguments, and cannot book without a valid hold and the patient's confirmation.

**Models.** Groq `openai/gpt-oss-120b` answers first. Claude Haiku (`claude-haiku-5-5`) takes over when Groq is rate-limited or failing, or alone if no Groq key is set. With neither key, the assistant is off and manual booking still works.

---

## Tech stack

| Layer         | Technology                                                                                       |
| ------------- | ------------------------------------------------------------------------------------------------ |
| Monorepo      | pnpm 12 workspaces + Turborepo 2, TypeScript ~6.0 (strict)                                       |
| Frontend      | Next.js 16 (App Router), React 19, Tailwind CSS v4, next-intl 4, TanStack Query, React Hook Form |
| API           | Node 22, Express 5 (REST under `/api/v1`), pino, Zod                                             |
| Database      | PostgreSQL 17 with Prisma 7 (`@prisma/adapter-pg`), raw SQL constraints                          |
| Queues        | Redis 7 + BullMQ (notifications, reminders, hold cleanup)                                        |
| AI agent      | LangGraph.js + LangChain.js, Groq with Claude fallback, Postgres checkpointer                    |
| Agent tracing | Langfuse over OpenTelemetry (optional; emails and phone numbers masked)                          |
| Channels      | Email via Nodemailer/SMTP, WhatsApp Cloud API, Vapi voice                                        |
| Payments      | Dodo Payments card subscriptions (fake gateway in development)                                   |
| Errors        | Sentry (web and API, optional; no personal data sent)                                            |
| Testing       | Vitest, Supertest, Playwright                                                                    |
| Local infra   | Docker Compose: Postgres, Redis, Mailpit                                                         |

**Architecture rules.** The Next.js app renders UI and calls the API: it holds no business logic and never touches the database. Inside the API, `server.ts` is the only file that creates real infrastructure; everything else receives its dependencies, so modules can be tested with fakes. Each API module is split into `routes → controller → service → repo`. Full detail in [`context/architecture-context.md`](context/architecture-context.md).

---

## Repository layout

```text
apps/
├── web/                 @mediagent/web — Next.js UI
│   ├── messages/        en.json, rw.json, fr.json
│   └── src/
│       ├── app/[locale]/(public)/     landing, /h/[slug] hospital page, /book, /chat, /appointments, /privacy
│       ├── app/[locale]/(auth)/       login, signup, password reset, email verification, invitations
│       ├── app/[locale]/(dashboard)/  /dashboard/admin | reception | doctor, /platform
│       ├── features/                  one folder per feature (UI + API hooks)
│       └── components/                ui primitives, layout, providers, common
└── api/                 @mediagent/api — Express REST API
    ├── src/
    │   ├── server.ts    composition root (creates infra, starts workers)
    │   ├── worker.ts    standalone worker process
    │   ├── modules/     auth, hospitals, staff, departments, doctors, availability, appointments,
    │   │                patients, public-booking, conversations, notifications, reports, billing, …
    │   ├── agent/       LangGraph graph, tools, prompts (en/rw/fr), guardrails
    │   ├── channels/    web chat, WhatsApp, voice, handover
    │   ├── jobs/        BullMQ workers and schedulers
    │   └── infra/       database, Redis, LLM, mailer, WhatsApp, payments, tracing, Sentry
    ├── test/            integration tests against a real test database
    └── evals/           agent conversation evals
packages/
├── db/                  @mediagent/db — Prisma schema, migrations, seed, client factory
├── shared/              @mediagent/shared — Zod schemas, constants, types (pure TS)
└── config/              @mediagent/config — shared tsconfig and ESLint presets
context/                 product, architecture, UI, standards, workflow, progress
docs/                    plan, user guide, operations, billing, compliance, WhatsApp, voice
scripts/                 database backup, restore check, load test
source-material/         original project brief (read-only)
```

---

## Getting started

### Requirements

- **Node 22+** (see `.nvmrc`)
- **pnpm 12** (`corepack enable pnpm`)
- **Docker** (for local Postgres, Redis, and Mailpit)

### First run

```bash
cp .env.example .env      # one env file at the repo root
pnpm install              # also generates the Prisma client
pnpm infra:up             # Postgres :5432, Redis :6379, Mailpit :1025 / :8025
pnpm db:migrate           # create the tables
pnpm db:seed              # sample hospitals, staff, and a patient
pnpm dev                  # web + API in watch mode
```

| Service              | Address                                                            |
| -------------------- | ------------------------------------------------------------------ |
| Web app              | http://localhost:3000                                              |
| API                  | http://localhost:4000/api/v1                                       |
| Health checks        | `/api/v1/health/live`, `/api/v1/health/ready` (database and Redis) |
| Mailpit (test inbox) | http://localhost:8025                                              |

Every email the API sends locally (login codes, invitations, confirmations) lands in Mailpit, so nothing is sent for real.

To try the AI assistant, set `GROQ_API_KEY` and/or `ANTHROPIC_API_KEY` in `.env`, restart `pnpm dev`, and open the sample hospital's chat page (`/en/h/<slug>/chat`).

To stop: `Ctrl+C` in the `pnpm dev` terminal, then `pnpm infra:down`.

---

## Sample accounts

`pnpm db:seed` creates these accounts for **local development only**. All staff accounts use the password `DevPassword123!`.

| Email                       | Role                                                                   |
| --------------------------- | ---------------------------------------------------------------------- |
| `superadmin@mediagent.test` | Platform super admin                                                   |
| `admin@citycare.test`       | CityCare · Hospital admin                                              |
| `reception@citycare.test`   | CityCare · Receptionist                                                |
| `dr.doe@citycare.test`      | CityCare · Doctor                                                      |
| `admin@hillside.test`       | Hillside Clinic · Hospital admin (second tenant, for isolation checks) |

Patients sign in with an email code rather than a password; the seeded patient is `patient@citycare.test`, and the code appears in Mailpit. The seed refuses to run when `NODE_ENV=production`. A role-by-role walkthrough is in [`docs/user-guide.md`](docs/user-guide.md).

---

## Configuration

All settings live in a single `.env` at the repo root; [`.env.example`](.env.example) documents every variable. The API validates its environment at startup and refuses to start with a bad value.

| Group    | Key variables                                                                                                | Notes                                               |
| -------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Core     | `DATABASE_URL`, `REDIS_URL`, `API_PORT`, `CORS_ORIGINS`, `WEB_URL`                                           | Defaults match `docker-compose.yml`                 |
| Auth     | `JWT_ACCESS_SECRET`, `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`                                    | Generate the secret with `openssl rand -base64 48`  |
| Email    | `EMAIL_PROVIDER` (`smtp` or `log`), `SMTP_*`, `EMAIL_FROM`                                                   | Any SMTP provider in production                     |
| AI       | `GROQ_API_KEY`, `GROQ_MODEL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`                                         | Assistant is off without either key                 |
| Tracing  | `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`                                            | Optional                                            |
| Workers  | `RUN_WORKERS`                                                                                                | `false` = run the worker as a separate process      |
| Web      | `NEXT_PUBLIC_API_URL`                                                                                        |                                                     |
| WhatsApp | `WHATSAPP_PROVIDER` (`log` or real), `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Phone number id is set per hospital                 |
| Voice    | `VAPI_WEBHOOK_SECRET`, `PUBLIC_API_URL`, `VAPI_*`                                                            | Vapi number is set per hospital                     |
| Errors   | `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`                                                                       | Optional                                            |
| Payments | `PAYMENTS_PROVIDER` (`fake` or `dodo`), `DODO_PAYMENTS_*`, `DODO_PRODUCT_*`                                  | `fake` activates checkout after 3 s, no money moves |
| Tests    | `TEST_DATABASE_URL`                                                                                          | Created and migrated automatically by `pnpm test`   |

Never commit `.env`.

---

## Scripts

Run from the repo root.

| Command                                      | What it does                                         |
| -------------------------------------------- | ---------------------------------------------------- |
| `pnpm dev`                                   | Run web and API in watch mode                        |
| `pnpm build`                                 | Build every package and app                          |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Quality gates (also run in CI)                       |
| `pnpm eval`                                  | Run the agent evals (needs an LLM key)               |
| `pnpm format` / `pnpm format:check`          | Prettier                                             |
| `pnpm db:migrate`                            | Apply migrations in development                      |
| `pnpm db:seed`                               | Load sample data (safe to re-run)                    |
| `pnpm db:generate`                           | Regenerate the Prisma client                         |
| `pnpm infra:up` / `pnpm infra:down`          | Start or stop the Docker services                    |
| `pnpm db:backup`                             | `pg_dump` to `backups/`                              |
| `pnpm db:restore-check <dump>`               | Restore a dump into a throwaway database and compare |

Per-package commands:

```bash
pnpm --filter @mediagent/api dev:worker   # run BullMQ workers on their own (with RUN_WORKERS=false)
pnpm --filter @mediagent/db db:deploy     # apply migrations in production
pnpm --filter @mediagent/db db:studio     # browse the database in Prisma Studio
```

---

## Testing and agent evals

- **Unit tests** cover pure logic: the availability engine, the appointment state machine, the notification planner, templates, guardrails, and agent routing.
- **Integration tests** (`apps/api/test/`) run the real API against a separate `mediagent_test` database, created and migrated automatically. They include tenant isolation (Hospital A gets 403 on Hospital B), the 50-way concurrent booking test, rate limits, consent, retention, and every channel.
- **Agent evals** (`apps/api/evals/`) run scripted conversations against a real model: booking, language, safety (emergency, prompt injection, out of scope), WhatsApp, and voice.

**CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs format, lint, typecheck, test, and build on every push to `main` and every pull request. A separate workflow ([`agent-evals.yml`](.github/workflows/agent-evals.yml)) runs the evals when the `GROQ_API_KEY` secret is set.

---

## API overview

All endpoints sit under `/api/v1`.

| Path                            | Purpose                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health/live`, `/health/ready` | Liveness and readiness (never rate-limited)                                                                                                   |
| `/auth/...`                     | Staff login, refresh, password reset, invitations; patient email codes                                                                        |
| `/public/hospitals/...`         | Public hospital profile, departments, slots, and patient booking                                                                              |
| `/hospitals/:hospitalId/...`    | Tenant-scoped staff routes: staff, departments, doctors, availability, appointments, patients, conversations, notifications, reports, billing |
| `/webhooks/whatsapp`            | WhatsApp Cloud API webhook (off until its secrets are set)                                                                                    |
| `/webhooks/vapi`, `/voice/llm`  | Vapi server messages and the custom-LLM endpoint                                                                                              |

Errors share one JSON shape, and request bodies are validated with the Zod schemas in `packages/shared`, the same ones the web forms use.

---

## Plans and billing

New hospitals sign up themselves, go through a setup wizard, and start a 30-day **Standard** trial. Payment is a card subscription through Dodo Payments.

| Plan     | Price / month | Doctors   | Assistant conversations / month | Channels             |
| -------- | ------------- | --------- | ------------------------------- | -------------------- |
| Starter  | $10.99        | 5         | 500                             | Web                  |
| Standard | $30           | 20        | 2,000                           | Web, WhatsApp        |
| Pro      | $80           | Unlimited | 10,000                          | Web, WhatsApp, Voice |

Reception booking and email notifications are included in every plan. When a paid period ends, everything keeps working for a 7-day grace period with warnings, then pauses. Details in [`docs/billing.md`](docs/billing.md).

---

## Security and privacy

- Argon2 password hashing; short-lived JWT access tokens with rotating refresh tokens in cookies.
- Role-based access plus tenant middleware on every hospital route; composite foreign keys stop the database from mixing hospitals' rows.
- Tokens, one-time codes, and refresh tokens are stored only as SHA-256 hashes.
- Rate limits on auth, chat, and webhooks; signed webhook verification.
- Patient consent, data-subject rights (access and erasure), and data retention, following Rwanda's data protection law (Law No. 058/2021). See [`docs/compliance.md`](docs/compliance.md).
- Personal data is masked in logs and traces and never sent to Sentry.

---

## Project status

All 13 phases of [`docs/PLAN.md`](docs/PLAN.md) are built. Phases 0–7 form the MVP and the pilot gate. Remaining go-live work:

- Hosting and a staging deploy
- Real provider accounts: SMTP sender domain, WhatsApp Business verification, a Vapi phone number, a Dodo Payments business
- Final legal texts (privacy policy, terms) and a data protection officer contact
- Native-speaker review of Kinyarwanda and French copy
- A two-week pilot with one clinic

Day-to-day progress is tracked in [`context/progress-tracker.md`](context/progress-tracker.md).

---

## Further documentation

| Document                                                   | Contents                                                     |
| ---------------------------------------------------------- | ------------------------------------------------------------ |
| [`docs/user-guide.md`](docs/user-guide.md)                 | Using the app, role by role, with the sample data            |
| [`docs/PLAN.md`](docs/PLAN.md)                             | Phased build plan and "done when" criteria                   |
| [`docs/operations.md`](docs/operations.md)                 | Backups, restore checks, monitoring, load test results       |
| [`docs/billing.md`](docs/billing.md)                       | Plans, Dodo Payments setup, grace and pause rules            |
| [`docs/compliance.md`](docs/compliance.md)                 | Data protection, consent, retention                          |
| [`docs/whatsapp-templates.md`](docs/whatsapp-templates.md) | WhatsApp message templates to submit for approval            |
| [`docs/voice-setup.md`](docs/voice-setup.md)               | Connecting a Vapi phone number                               |
| [`context/`](context/)                                     | Product overview, architecture, UI, code standards, workflow |
| [`AGENTS.md`](AGENTS.md)                                   | Rules for AI coding agents working in this repo              |
