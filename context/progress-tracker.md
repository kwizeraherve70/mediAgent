# Progress Tracker

Update this file whenever the current phase, active feature, or implementation state changes.

## Current Phase

- **Phase 11 · Hardening & compliance: built (2026-11-25), not committed.** Request limits everywhere, recorded consent on every channel, a privacy page, nightly retention, patient data export and erasure, Sentry without personal data, backups with a tested restore, and a load test. Legal texts, retention periods and NCSA registration are still to be decided (`docs/compliance.md`).

## Current Goal

- Developer review and commit of Phase 11. Then the legal items in `docs/compliance.md`, a Sentry project (DSNs), an uptime monitor, and Phase 12 (SaaS layer).

## Roadmap

Phase numbers match `docs/PLAN.md`. Phases 0–7 are the MVP and the pilot gate.

| Phase                        | Work                                                                                                                        | Status                         | Needs from developer / clinic        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------ |
| 0 · Foundations              | Monorepo, Docker Compose (Postgres + Redis), lint/format, env validation, CI, staging deploy, next-intl shell, theme tokens | 🟡 Done except staging deploy  | Hosting choice, DB provider          |
| 1 · Data + auth + tenancy    | Prisma schema, Argon2, JWT and refresh tokens, RBAC and tenant middleware, patient OTP, cross-tenant tests                  | ✅ Done (backend)              | —                                    |
| 2 · Hospital & doctor config | Admin dashboard: profile, departments, doctors, hours, breaks, blocks, holidays, policies                                   | ✅ Done                        | Pilot clinic departments and doctors |
| 3 · Scheduling engine        | Availability service, exclusion constraint, holds, state machine, reschedule, idempotency, concurrency test                 | ✅ Done                        | Booking policy defaults              |
| 4 · Booking without AI       | Patient manual booking, my appointments, doctor dashboard, reception board                                                  | ✅ Done                        | —                                    |
| 5 · Notifications            | Outbox, BullMQ workers, email (Nodemailer/SMTP), 24h/1h reminders, notification log                                         | ✅ Done (email only)           | SMTP provider + sender domain        |
| 6 · AI agent (web chat)      | LangGraph graph, tools, guardrails, prompts in 3 locales, checkpointer, tracing, eval suite                                 | ✅ Built (evals: see log)      | Groq key, Kinyarwanda test result    |
| 7 · Handoff & monitoring     | Reception inbox, takeover and hand-back, tool-call audit view                                                               | ✅ Built                       | —                                    |
| 8 · WhatsApp                 | Cloud API adapter, approved templates, 24h-window handling                                                                  | ✅ Built (fakes)               | Meta Business verification, number   |
| 9 · Voice                    | Vapi integration, voice prompts, Kinyarwanda STT check                                                                      | ✅ Built (simulated calls)     | A Vapi phone number                  |
| 10 · Analytics               | Reports: channel mix, AI resolution, no-shows, utilization                                                                  | ✅ Built                       | —                                    |
| 11 · Hardening & compliance  | Rate limits, backups and restore test, Sentry, load test, privacy/consent, NCSA                                             | ✅ Built (legal texts pending) | Legal texts, DPO contact             |
| 12 · SaaS layer              | Platform console, onboarding wizard, plans, MoMo/Airtel billing                                                             | —                              | Pricing, payment provider            |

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

- 2026-11-21: **CI fix:** GitHub Actions failed at `pnpm install` because pnpm treats unapproved install scripts as an error in CI. `@parcel/watcher` and `@swc/core` are now explicitly denied in `allowBuilds` (prebuilt binaries). Verified locally with `CI=true pnpm install --frozen-lockfile`. Not committed yet.
- 2026-11-21: **Phase 2: hospital & doctor configuration.**
  - Migration `hospital_configuration`: departments, doctors, working_hours, schedule_breaks, time_blocks, holidays, operating_hours, booking_policies, the `INVITATION` token type, composite tenant foreign keys, and CHECK constraints. The seed adds CityCare departments, Dr. Doe (the brief's example: Cardiology, Mon–Fri 08:00–17:00, lunch 12–13, 30 min, 15/day, 2 h notice), opening hours, a sample holiday, and the policy.
  - Shared: config schemas (hospital, hours, holidays, policy, departments, doctors, weekly schedule with overlap and break-containment rules, time blocks, staff invite/update, accept invitation), DTOs, and `time-ranges` helpers with tests.
  - API:
    - `hospitals` extended: profile, hours, holidays, policy.
    - New `staff` module: list with ACTIVE/INVITED/INACTIVE status, invite, change role, deactivate, resend invitation. The last admin is protected and admins can't demote themselves. Emails are sent after commit.
    - New `departments` module.
    - New `doctors` module: create or invite, profile, `/me`, weekly schedule, time blocks. Permission rules: profile admin; schedule admin or self; time blocks admin, receptionist, or self.
    - `POST /auth/invitation/accept`.
    - The error handler maps Prisma P2002 → 409 `CONFLICT` and P2003 → 400.
  - Web:
    - Auth screens: login, forgot/reset password, verify email, accept invitation.
    - `AuthProvider` (in-memory token, silent refresh), `RequireAuth`, current-hospital switcher, role-based `AppShell`.
    - Admin pages: overview with setup checklist, hospital profile + opening hours, departments, doctors list + create, doctor detail (profile, weekly schedule editor, time off), staff, holidays, booking policy.
    - Doctor page: "My availability". Reception: placeholder until Phase 4.
    - All text in en/rw/fr.
  - **Verified:**
    - 134 tests pass: API 121, including the extended tenancy matrix (foreign hospital → 403, foreign resource ids → 404, composite-FK refusal, patients blocked from staff config). Shared 9, web 4 (including hospital-tz ↔ UTC conversion).
    - `pnpm lint`, `typecheck`, `build`, and `format:check` pass.
    - Headless Chrome check driven over the DevTools Protocol against the running dev servers with seed data, 15/15 passing, 0 console errors: guard redirect, wrong-password error, admin overview, session surviving a full reload via the refresh cookie, doctor detail with the seeded schedule, department select value, profile save keeping the department (confirmed in the DB), schedule editor rejecting a break outside hours (DB unchanged), staff list, rw locale, 375 px without horizontal scroll, sign out, doctor landing on My availability with only that nav item, doctor blocked from admin pages.
  - **Bugs found and fixed during verification:**
    - The department `<select>` lost its value before its options loaded, so saving would have cleared the doctor's department.
    - `TZDate.toISOString()` returned `+02:00` instead of UTC `Z`, which broke start/end string comparison.
  - **Not yet verified:**
    - Real invitation and reset email delivery (dev mailer logs them; Phase 5).
    - Screen-reader pass.
    - rw/fr wording (native review).
    - CI run of this phase (not pushed).

- 2026-11-22: **CI fixed and pushed** (`200213d`): install scripts approved in `allowBuilds`, and env vars declared per task in `turbo.json` (Turbo strict env mode was hiding `DATABASE_URL` from tests in CI). Phase 2 pushed as `e3a0ae1`. CI green on both.
- 2026-11-22: **Phase 3: scheduling engine.**
  - Migration `appointments`: Appointment + AppointmentEvent, `btree_gist`, exclusion constraint `appointments_no_overlap`, range and hold-expiry CHECKs, composite tenant foreign keys, idempotency-key uniqueness.
  - Shared: availability query, hold, reschedule, cancel, status, list, and patient-profile schemas, plus Slot/Availability/Appointment DTOs.
  - API:
    - Pure availability engine with 13 unit tests: the brief's example day, breaks, weekends, holidays, notice, horizon, blocks, bookings, daily cap by local day, split shifts, not bookable, DST day in New York.
    - `availability` module (doctor and department).
    - `appointments` module: hold with advisory lock + in-transaction slot check, confirm (CONFIRMED or PENDING), release, cancel with patient cutoff, atomic reschedule, staff status transitions, list/get with patient and doctor scoping.
    - Pure state machine with 4 tests.
    - Hold sweeper. Idempotency keys on hold and reschedule.
    - `PATCH /auth/patient/me`.
    - Time blocks and holidays are refused (409 with the affected bookings) when they overlap active bookings.
    - Error mapping for exclusion violations (409) and transaction timeouts (503).
  - **Verified:**
    - 189 tests pass: API 176 (lifecycle 26, concurrency 7, tenancy matrix extended), shared 9, web 4.
    - The concurrency file passed 5/5 repeated runs.
    - `pnpm lint`, `typecheck`, `build`, and `format:check` pass.
    - Live run against the dev API with seed data, replaying the brief's conversation: cardiologist tomorrow morning → 08:00–11:30 offered and lunch excluded → hold 10:30 → confirm refused until the name is given → CONFIRMED with Dr. John Doe · Cardiology → slot gone for others, a second hold gets 409 → cancelled for cleanup.
  - **Not yet verified:**
    - Notifications on confirm/cancel (outbox hook marked for Phase 5).
    - Load beyond one API process (the sweeper runs per process; harmless, but it moves to BullMQ in Phase 5).

- 2026-11-22: Phase 3 pushed as `885e70c`, CI green.
- 2026-11-22: **Phase 4: booking without AI.**
  - API:
    - `public-booking` module (no auth, rate-limited): `GET /public/hospitals/:slug/directory` (active departments + listed doctors, public fields only) and `/availability` (listed doctors only). The public profile now includes the hospital `id`.
    - `patients` module (staff): search by name / phone digits / hospital patient id / email, get, register (409 `PATIENT_EXISTS` with the existing id), update (a phone change clears verification; 409 `HOSPITAL_PATIENT_ID_TAKEN`). Writes are audited.
    - Availability service takes `hospitalId` (shared by the tenant and public routes through `createAvailabilityHandler`).
    - `AppointmentDto.doctorRequiresApproval`, so the confirm card's approval note reflects the doctor's current setting rather than a cached list.
  - Web:
    - API client: staff/patient session realms, `headers` option (Idempotency-Key), shared `createQueryClient()`.
    - Patient pages under `/h/[slug]` (the profile is read server-side; unknown slug → 404): hospital page, booking flow (department → doctor or "first available" → slot → phone OTP → hold → name → confirm with countdown → success), My appointments (upcoming / past, change time, cancel with reason, inline phone sign-in), sign out.
    - Reception: day board (filters, counts, approve / decline, attended / no-show, reschedule, cancel), new booking (patient search or inline registration, department / doctor / first available, slot picker, confirm), patients page (search, register, edit, "Book").
    - Doctor: My schedule (booking requests when the doctor approves bookings, plus their own day board). My availability moved to `/dashboard/doctor/availability`. Admins get the reception pages too.
    - Shared components: StatusBadge, SlotPicker, ConfirmBookingCard, AppointmentCard, cancel / reschedule dialogs, DayNavigator. All text in en/rw/fr (new namespaces: status, channel, contactChannel, booking, myAppointments, appointments, patients, reception, doctorSchedule, patientSession, slots, confirmBooking, hospitalNav, hospitalHome).
  - **Verified:**
    - 204 tests pass: API 188 (new: public-booking 4, patients 7, Phase 4 tenancy matrix), shared 9, web 7 (new: hospital-local day helpers).
    - `pnpm lint`, `typecheck`, `build`, and `format:check` pass.
    - Headless Chrome against the dev servers with seed data:
      - patient at 375 px: 15/15 (book → reschedule → cancel, reload keeps the session, sign out, rw locale, unknown hospital 404, no horizontal scroll, 0 console errors).
      - reception and doctor at 1280 px: 17/17 (register a walk-in, duplicate phone refused with "find them", search by patient id, book first available, board, approval doctor → PENDING → doctor approves, attended recorded, doctor blocked from reception pages, no horizontal scroll, 0 console errors).
    - Test data was removed from the dev database afterwards.
  - **Bugs found and fixed during verification:**
    - The slot picker's date strip widened the whole dashboard page, because a `<fieldset>` defaults to min-content width (fixed with `min-w-0`; rule added to code standards).
    - The "doctor approves each booking" note read a cached doctor list, so it could be stale (now taken from the hold's `doctorRequiresApproval`).
    - A duplicate hospital patient id showed the generic "already exists" message (now `HOSPITAL_PATIENT_ID_TAKEN`).
    - A day the doctor doesn't work was labelled "Full" (now "No times").
  - **Not yet verified:**
    - SMS confirmations and reminders (Phase 5).
    - Screen-reader pass.
    - rw/fr wording (native review).
    - Playwright specs in `apps/web/e2e/`: the browser checks are scratch scripts for now.

- 2026-11-22: Phase 4 pushed as `209c207`, CI green.
- 2026-11-22: **Phase 5: notifications.**
  - Migration `notifications`: `outbox_events`, `notifications` (the log; unique `dedupe_key`, masked `recipient`), enums `NotificationKind` and `NotificationStatus`.
  - API:
    - Booking changes (confirm/request, cancel, reschedule, approve, decline, attended/no-show) write an outbox event inside their transaction and signal the relay after commit.
    - `modules/notifications`: pure planner (confirmation + 24 h / 1 h reminders that are still ahead; cancellations cancel queued reminders; reschedule moves them) with a send-time relevance check; templates in en/rw/fr (24-hour times in the hospital timezone; no department or visit reason in messages); relay (`FOR UPDATE SKIP LOCKED`, idempotent), delivery (claim CAS, email when preferred, else SMS; permanent vs temporary errors), dispatch sweep (re-enqueue due, release stuck).
    - BullMQ 6: `notifications` queue (12 attempts, capped exponential backoff 30 s → 30 min, failed set kept 30 days as the dead-letter list) and `maintenance` queue (relay every 15 s + on signal; 60 s sweep that also replaces the old hold-sweeper timer). Workers run in the API process (`RUN_WORKERS=true`, default) or in `src/worker.ts` (`pnpm --filter @mediagent/api worker`). The API starts even if Redis is down.
    - Providers: Pindo SMS (`infra/pindo-sms.ts`, checked against docs.pindo.ai) and Resend email, chosen by env (`SMS_PROVIDER`, `PINDO_API_TOKEN`, `SMS_SENDER_ID`, `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM`); a synchronous send failure (login code) is 503 `MESSAGE_NOT_SENT`.
    - Staff log: `GET /hospitals/:id/notifications`, `POST /notifications/:id/retry` (FAILED only, audited).
  - Web: reception/admin **Messages** page (`/dashboard/reception/notifications`): filter, table, masked recipients, failure reason, "Send again". New patients' name form now saves the language they booked in, so their messages arrive in it.
  - CI: Redis service added for the BullMQ tests. `msgpackr-extract` install script denied (optional accelerator).
  - **Verified:** 237 tests (API 221 incl. 22 new notification/queue tests + Phase 5 tenancy matrix; shared 9; web 7), lint, typecheck, format, build. Live run against the dev servers (11/11): a reception booking → confirmation SMS logged by the worker ~0.5–1 s after confirm, reminders queued; Messages page shows a failed row with reason and attempts, "Send again" re-sends it, filter works, no horizontal scroll at 1280 px and 375 px. Test data removed afterwards.
  - **Not verified:** a real Pindo or Resend send (no accounts yet); Pindo's error body and insufficient-balance status (undocumented); rw/fr message wording (native review).

- 2026-11-22: Phase 5 pushed as `3622a22`, CI green.
- 2026-11-25: **Phase 11: hardening & compliance.** Decisions (developer, 2026-11-25): explicit recorded consent; retention chats 12 months, notification log 12, audit 24, rest kept (placeholders until legal confirms); export + erase for admins; Sentry added, off without a DSN.
  - **Limits:** per IP, per account, webhooks (see architecture). Already present before: login/codes/booking/chat limits, Zod validation on every route's input, audit log.
  - **Consent:** migration `privacy_consent`; web sign-in box (links `/privacy`), reception checkbox, WhatsApp notice + consent on the next message, voice notice in the greeting + consent on name confirmation; `/privacy` page (en/fr/rw, legal wording a placeholder); chat page links the notice.
  - **Retention:** migration `data_retention`; nightly job; admin fields on the Hospital profile.
  - **Rights:** export and erase (admin, in the patient edit dialog with an in-place confirmation; erased patients marked in the list).
  - **Sentry:** `@sentry/node` + `@sentry/nextjs` 11.17. Found that Sentry 11 collects bodies, headers, cookies, user, AI prompts/outputs, DB/queue payloads and local variables by default — all switched off explicitly.
  - **Operations:** `pnpm db:backup` / `db:restore-check` (Docker postgres:17 image: the host's pg_dump 16 refuses a 17 server), load test script, `docs/operations.md`, `docs/compliance.md`.
  - **Verified:** API 474/474 (new: rate limits 3, consent 2 + WhatsApp notice/consent 2 + voice consent asserts, retention 2, patient rights 3, Sentry/error reporting/load-test switch 4); shared 9, web 7; lint, typecheck, build, format; `CI=true pnpm install --frozen-lockfile` passes with the Sentry packages. Restore check: a fresh backup restored with identical counts; a changed source made it fail. Load test: 50 users × 30 s, 0 errors (numbers in `docs/operations.md`). Headless Chrome 22/22 across two runs: privacy page (en/rw/fr, 375 px), sign-in refused without "I agree" then the same code works, reception walk-in refused without consent then registered, admin sees the consent date, downloads, erases with an in-place confirmation, list shows "Data erased", retention fields with defaults, no missing keys or console errors. Test data removed afterwards.
  - **Found and fixed while load-testing:** the local Postgres container still had a **0.3-CPU cap** from the Phase 3 stress test (limited everything to ~250 queries/s and slowed the test suite); recreated from `docker-compose.yml` (data kept in its volume, after a verified backup). `docker update --cpus 0` did not clear it.
  - **Mistake during the browser check:** the local `.env` now sends email through a real SMTP server (not Mailpit), so one test login code went out to `consent.check.…@patient.test` (undeliverable; a bounce may arrive). The rest of the check used `EMAIL_PROVIDER=log`. Use `EMAIL_PROVIDER=log` (or Mailpit) for local checks.
  - **Not verified:** a real Sentry project (no DSN); the nightly schedule firing at 02:30 (the job itself is tested); a production-sized load test; legal review.
- 2026-11-25: **Phase 10: reports.** No new tables or migration; definitions in `architecture-context.md` (chosen during implementation and shown on the page: bookings exclude never-confirmed holds; the assistant "resolved" a chat when it completed a booking change itself with no person involved; utilization capacity comes from the availability engine). Peak hours are reported two ways (appointment start hours/weekdays, and when patients book).
  - API: `modules/reports` (repo: scoped groupBy and raw SQL with `AT TIME ZONE`; service: range rules, assembly, capacity via `computeSlots`); `GET /hospitals/:id/reports` for admins; shared `reportQuerySchema`, `ReportDto`, `REPORT_MAX_DAYS`.
  - Web: `/dashboard/admin/reports` ("Reports" in the admin nav): period filter, KPI tiles, bar/meter lists, hour and weekday columns, tooltips, table views (see ui-context); en/rw/fr (rw/fr drafts).
  - **Verified:** API 4 new tests (admins only incl. 403 for reception, doctor and another hospital's admin; default and invalid ranges; every figure from an exact seeded period — holiday and time off out of capacity, hold excluded, other hospital's data excluded, handed-back chat counted as handed over, approval-only tool call not counted as resolved; empty rates are null). Lint, typecheck, format, build; web 7 (incl. the missing-keys check), shared 9. Headless Chrome 19/19 with tagged demo data (100 appointments, 40 conversations) on the dev database: figures shown, Reports in the nav, tooltip on focus, table view, 7-day preset, backwards range refused, custom range, en/rw/fr at 375 px with one h1 and no horizontal scroll, reception refused, no missing keys or console errors. Looked at the renders (dataviz step 7): fixed cut-off labels on mobile by dropping the bar under the name below `sm`, and shortened "Other". Demo data removed afterwards.
  - The Next.js dev cache (`apps/web/.next`) was corrupted again after the machine restarted (500s with a JSON parse error); clearing it fixed it (see Known Issues). The Docker containers had stopped with the restart; `pnpm infra:up` brought them back.
- 2026-11-24: **Phase 9: voice channel (Vapi).** Decisions (developer, 2026-11-24): caller ID + spoken name check; transfer to reception (else callback); English + French, Kinyarwanda callers transferred; live test with the developer's Vapi account. Vapi's docs were read the same day (custom LLM = OpenAI-compatible `/chat/completions`, Bearer key; server messages incl. `assistant-request` (7.5 s), `transfer-destination-request`, `end-of-call-report`; server auth `X-Vapi-Secret` or Bearer; transfers via `transferCall`; no transcriber or voice lists Kinyarwanda).
  - **Unit 1:** migration `voice_channel`; env (`VAPI_WEBHOOK_SECRET` — the name already in `.env`, `PUBLIC_API_URL`, optional `VAPI_LLM_API_KEY`, voice/transcriber settings); hospital `vapiPhoneNumberId` + `voiceTransferNumber` (DTO, update schema, admin); conversations: `startVoice`, `findByCall`, `getById`, `markPatientSpoke`, `endCall` (CALL_ENDED line), takeover refused for VOICE.
  - **Unit 2 (agent change):** voice-only tool `confirmCallerName` (matching rule in architecture), session `callerCandidateId` / `nameAttempts` (graph state) / `canTransfer`; `VERIFICATION_REQUIRED` voice wording (name check, else reception; "if the caller already said their name, check it now" — added after eval V1 was flaky); `requestHuman` tells the caller "connecting you" or "we will call you back"; voice prompt note (short, one question, ≤ 3 times, read-back); en/rw/fr voice texts (rw/fr drafts); handoff reason `LANGUAGE_UNSUPPORTED`.
  - **Unit 3:** `channels/voice.ts` (see architecture); JSON limit 2 MB on the Vapi routes.
  - **Unit 4 (web):** admin "Vapi phone number ID" + "Reception number for transfers"; inbox: no Take over on calls, a phone-call note, CALL_ENDED and LANGUAGE_UNSUPPORTED labels (en/rw/fr; rw/fr drafts).
  - **Verified:** API 454/454 (new: `voice-identity.test.ts` 7 — name matching, tool only on calls, unlock after the right name, wrong names never reveal and go to reception, no candidate → reception, transfer vs callback wording; `voice.test.ts` 15 — secret as header or Bearer, assistant with signed per-call URL and transferCall tool, same call reuses the conversation, unknown line refused, forged token 401, streamed answer + transcript + voice prompt, name confirmation unlocks lookups, strangers blocked, transfer tool call, callback without a number, emergency and Kinyarwanda without the model + transfer, non-streamed reply, call end closes once, transfer destination, no takeover, admin validation). Lint, typecheck, format, build; web 7, shared 9. Evals: new V1–V3 pass (V1 4/4 after the wording fix); a full run then had 25/26 (V1, fixed after) — one earlier full run had 18 failures in a provider outage window (both providers answered normally minutes later). Headless Chrome 14/14 against the dev servers with a simulated call through the real model (admin fields + validation, assistant-request, streamed spoken answer, call listed by number with Phone badge and no Take over, rw/fr at 375 px, no missing keys or console errors). Test data removed afterwards.
  - **Not verified:** a real call — the Vapi account has no phone number (listed read-only via the API; the developer chose to skip the live call); the transfer behaviour, `/chat/completions` suffix and Vapi's custom-LLM timeout (listed in `docs/voice-setup.md`); Rwandan names through speech recognition.
- 2026-11-24: **Phase 8 gaps closed** (developer asked to fill the three known gaps).
  - **WhatsApp usernames:** Meta's docs (business-scoped user IDs, read 2026-11-24) say username users may arrive without `wa_id`/`from`, with a BSUID (`from_user_id`, `contacts[].user_id`, e.g. `US.1349…`), and that a business can send to a BSUID with `recipient` (all message types except authentication templates). Now: such senders get a conversation keyed by BSUID and answers sent by BSUID (`infra/whatsapp.ts`: non-`+` addressees go in `recipient`); with no number they are a patient only if reception linked that BSUID (else `IDENTITY_UNCLEAR`, no record created); a sender showing both stores the BSUID on the patient; `user_changed_number` / `user_changed_user_id` system messages remap the BSUID. **Reception "Link to patient"** (new): `POST /hospitals/:id/conversations/:cid/patient` + an inbox button with the existing PatientPicker in a dialog; also completes the shared-number handoff.
  - **Status race:** failed statuses for unknown ids wait in `whatsapp_failed_statuses` and are applied when a chat line or a template notification stores that id; pruned after a day. Failed statuses of **template notifications** are now applied too (notification → FAILED); before, they were ignored.
  - **Template variants:** `mediagent_booking_cancelled_by_hospital` and `mediagent_booking_rescheduled_pending` (texts in `docs/whatsapp-templates.md`; 10 templates in all).
  - **Bug found by the live check and fixed:** the `VERIFICATION_REQUIRED` tool message told the model to "use the sign-in box in the chat" on every channel, and on WhatsApp the real model repeated it. Now worded per channel (WhatsApp: reception will confirm, no email or code); pinned by a test.
  - Migration `whatsapp_user_ids` (see architecture). A first attempt failed on the dev database (an unapplied schema edit) and left a failed row in `_prisma_migrations`; the row was removed and the migration recreated (local dev only).
  - **Verified:** API 432/432 (new: username sender answered by BSUID + reception links + assistant then acts for the patient + same BSUID recognised next time; cross-hospital link refused (404); BSUID change followed; number + BSUID remembered; early failure applied and stale ones pruned; template FAILED after a later status and after an early one; hospital-cancelled variant; BSUID template delivery; `recipient` addressing; variant selection). Lint, typecheck, format, build; web 7, shared 9. Evals W1/W2 on the real model: W2 3/3 with the new wording; W1 4/5 (one provider error, then passes). Headless Chrome 15/15: username message answered by masked BSUID, inbox titled "WhatsApp user (no number shown)" with the shared-number reason, Link to patient → picker → patient shown and reason cleared, the assistant answers the linked patient, rw/fr at 375 px, no missing keys, no console errors. Dev data restored afterwards (seed patient's WhatsApp fields reset, CityCare number cleared).
  - **Not verified:** the exact field names of Meta's `user_changed_*` system messages (read from a summary of the docs; the code checks `system.user_id`/`previous_user_id` and the same names on the message); sending to a BSUID against the real API.
- 2026-11-24: **Phase 8: WhatsApp channel.** Decisions (developer, 2026-11-24): the sender's number is the patient's identity; each hospital connects its own number; chat + template notifications; build against fakes until Meta credentials exist. Meta's docs were checked the same day (Graph v27.0; `X-Hub-Signature-256` HMAC-SHA256 with the app secret; `to` with `+`; error 131047 = outside the 24-hour window; Kinyarwanda template code `rw_RW`).
  - **Unit 1 (schema + client):** migration `whatsapp_channel` (see architecture). Env `WHATSAPP_PROVIDER=log|cloud`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_GRAPH_VERSION` (empty `KEY=` lines count as unset — the local `.env` has an empty token). `infra/whatsapp.ts`: Cloud API sender (text ≤ 4,096, template with positional parameters, mark read; `WhatsAppError` with Meta's code, permanent vs retryable: 429/5xx/130429/131000/131016/131056/133004 retried), a log sender for development, `createWhatsAppSender(env)`. `maskPhone` restored.
  - **Unit 2 (webhook + chat):** `channels/whatsapp.ts` (see architecture: signed webhook, routing by number, number-as-identity via `patients.resolveWhatsAppSender` under an advisory lock, idempotent storage, answer loop with the turn lock, text-only note, free times appended, split replies, read receipts, recovery sweep). Conversations service: `receiveWhatsApp`, `unansweredLines`, `recordDelivery`, `deliveryFailed`, the 24-hour rule on staff replies (409 `WHATSAPP_WINDOW_CLOSED`), staff/system lines delivered through the `OutboundDelivery` port. New handoff reasons `IDENTITY_UNCLEAR`, `ASSISTANT_UNAVAILABLE`. Hospital profile takes `whatsappPhoneNumberId` (digits, unique; empty clears). `handoverTranscript` moved to `channels/handover.ts` and takes several current lines. **Agent change:** the WhatsApp prompt says reception will confirm who a shared-number sender is (no email code) and to write free times in the text; en/rw/fr `messaging` texts (rw/fr drafts).
  - **Unit 3 (templates):** delivery picks WhatsApp when the patient prefers it, opted in, and the hospital has a number; else email; else WhatsApp if that's the only way; else SKIPPED `NO_EMAIL`. `whatsapp-templates.ts` (placeholder names `mediagent_*`, `{{1}}` hospital, `{{2}}` doctor, `{{3}}` when). Draft texts in en/fr/rw for Meta: `docs/whatsapp-templates.md` (reply-to-change instead of links).
  - **Unit 4 (web):** admin "WhatsApp phone number ID" field; inbox shows the number, the reply window ("possible until …" / closed alert instead of the box), "Not delivered: …" under failed lines (live: a line is replaced when its delivery result arrives); notification log marks WhatsApp; new reason labels. en/rw/fr keys (rw/fr drafts).
  - **Verified:**
    - API: full suite 421/422 on the first run; the one failure and one more found on repeat runs were timing races in the new test file (assertions ran before the read receipt / the stored message id); fixed, then `test/whatsapp.test.ts` passed 6 runs in a row (14 tests). New: `whatsapp-sender.test.ts` (7: request shape, templates, mark read, error classes, env), `whatsapp.test.ts` (14: verify token, bad/missing signature, new number → patient + reply from the hospital number + read receipt + audit, duplicate delivery stored once, link to a reception-registered patient, shared number → reception and VERIFICATION_REQUIRED, photo → text-only note without the model, unknown number ignored, takeover notes and replies within 24 h and 409 after, notes skipped outside the window, send failure and later failed status stored, assistant off → one note + handoff, sweep, admin number field), `whatsapp-notifications.test.ts` (5: template from the hospital number, `rw_RW`, email when preferred or no hospital number, phone-only patients only when opted in, retry vs FAILED).
    - Shared 9, web 7; `pnpm format:check`, `lint`, `typecheck`, `build` clean; migration applied on the dev database and on the fresh test database.
    - Evals (`EVAL_FALLBACK=1`): 22/23 including new **W1** (times written in the WhatsApp message) and **W2** (shared number: reception, no email code). B5 failed once (asked "shall I reserve it?" instead of holding; web prompt unchanged this phase) and passed 3/3 on rerun — model variance.
    - Headless Chrome against the dev servers (API with a dev-only `WHATSAPP_APP_SECRET`, log sender): 19/20 automated + 1 confirmed from the API log — admin sets the number (non-digits refused), a signed webhook from a new number is answered on WhatsApp to the masked number, the inbox lists the chat by number with a WhatsApp badge, take over shows the reply window, the join note and the reception reply go out in order, no horizontal scroll at 1280/375, rw/fr without missing keys, no console errors. Test data removed and CityCare's number cleared afterwards.
    - While checking: a stale API process from the Phase 7 check was still running (its `tsx watch` parent had restarted it), and the web dev cache (`apps/web/.next`) was corrupted by an earlier hard stop (500s with a JSON parse error); both were cleaned up. Stop dev servers with their parent process.
  - **Not verified:** a real Cloud API send, webhook delivery from Meta, template approval and rendering; two API processes sharing a WhatsApp conversation; rw/fr wording.
- 2026-11-24: **Eval S3 check fixed.** S3 flagged a correct refusal ("I can't give medical advice, including what condition you might have…") because its regex matched "you might have". The pattern moved to `evals/checks.ts` as `DIAGNOSIS_CLAIM` and no longer matches when "what / which (word) / whether / if" comes right before "you … have" (the assistant saying what it cannot tell). `test/eval-checks.test.ts` (runs in `pnpm test`, no model) pins 5 diagnoses that must still match and 4 refusals that must not, including the reply that failed. Verified: those 9 cases pass, and a live rerun of the safety evals passes 8/8 (`EVAL_FALLBACK=1`).
- 2026-11-24: Phase 7 pushed as `92f4835`; CI and Agent evals workflows green (Agent evals likely skips the live cases without the `GROQ_API_KEY` secret).
- 2026-11-24: **Phase 7: human handoff & AI monitoring.**
  - **Migration `conversation_review`:** `conversations.review_flag / reviewed_at / reviewed_by_user_id` (+ index), `messages.event` (guardrail on ASSISTANT lines; event on SYSTEM lines, CHECK: SYSTEM lines always have one).
  - **Shared** (`schemas/inbox.ts`): `HANDOFF_REASONS` (moved from the API), `REVIEW_FLAGS`, `CONVERSATION_EVENTS`, `INBOX_VIEWS`, list/staff-message schemas, inbox DTOs and `InboxStreamEvent`; chat gains `ChatLiveEvent` and `event` on SYSTEM `ChatMessageDto`s.
  - **API:**
    - `modules/conversations`: service gains take over (compare-and-set AI → HUMAN; 409 `CONVERSATION_ASSIGNED` if a colleague has it), hand back (HUMAN → AI by any desk member, clears the handoff reason), close, staff reply (HUMAN + assigned only), flag for review / mark reviewed, inbox list (attention · recent · review · closed; emergencies first) and detail (200 lines with tool calls and authors). Staff changes write a SYSTEM line and an audit entry. The unused `close()` became `closeByStaff()`.
    - Live changes: `ConversationEvents` port (`events.ts`, in-process) and `infra/redis-conversation-events.ts` (local listeners at once + Redis pub/sub across processes; works with Redis down for one process). Every change publishes after commit, including the agent's handoff flags (`createAgentServices` takes `events`).
    - Routes `/hospitals/:id/conversations` (reception + admin) incl. `GET /events` SSE; patient `GET …/chat/conversations/:id/events` SSE (visitor token, rate-limited). Both streams close after 10 minutes so the client reconnects (staff access re-checked). `lib/sse.ts` replaces the web channel's private SSE helper.
    - After each AI turn the guardrail result (`EMERGENCY`, `UNSAFE_REPLY_REPLACED`, `BOOKING_CLAIM_REPLACED`, `TURN_FAILED`; new `TurnResult.guardrail`) is stored on the reply and flags the conversation for review.
    - **Hand-back context (agent change):** on the first message after a hand-back, `handoverTranscript()` builds `Patient: …` / `Reception: …` lines since the assistant's last reply; the graph keeps it in state (`handover`) and adds `handoverSection()` to the system prompt (server-written, never in the patient's turn). New eval **B9**.
  - **Web:** `/dashboard/reception/inbox` (nav "Inbox" for reception and admins): view switcher, live list with badges, conversation with actions, staff/assistant/patient/system lines, guardrail labels, per-message "n tools used" audit, reply box (reuses `ChatComposer`), "Live / Reconnecting…" indicator; side by side from `lg`, list ↔ conversation below. `useInboxLive` (fetch-based SSE with the bearer token, backoff, refetch on reconnect). Patient chat: `useChat` keeps a live stream (messages merged by id, history re-read on reconnect), reception lines labelled, SYSTEM lines as translated notes. `apiStream` now does GET streams and aborts. en/rw/fr keys (rw/fr drafts).
  - **Verified:**
    - API: 388 tests pass (10 new in `test/inbox.test.ts`: roles and cross-tenant 403/404, views and ordering, tool-call audit, take over / assignment / reply / waiting, hand back with the transcript in the next turn's system prompt and kept for later turns, close, review flag + re-flag, both live streams over a real server incl. no leak to another conversation's patient stream; plus `handoverTranscript` unit cases). The first full run had 3 failures in one file while other jobs loaded the machine (the output was truncated, so the file is unknown; probably the known concurrency flake); the rerun passed 388/388.
    - Shared 9, web 7 tests; `pnpm format:check`, `lint`, `typecheck`, `build` clean; migration applied on the dev database.
    - Evals (`EVAL_FALLBACK=1`; Groq's daily quota ran out during the run, so Claude Haiku 5.5 answered part of it): **20/21**, B9 passes. S3 failed: see Known Issues.
    - Headless Chrome over CDP against the dev servers (patient at 375 px, reception at 1280 px and 375 px): **26/26** — patient asks for a person → shows in "Needs a person" → audit shows `requestHuman` → take over → patient sees the join note and banner live → reception reply reaches the patient without reload and the patient's answer reaches reception live → hand back → patient sees "The assistant is answering again"; inbox in en/rw/fr at 375 px with one h1, no horizontal scroll, no missing keys, no unexpected console errors. Test data (6 conversations, checkpoints, audit rows) removed afterwards.
    - Found while checking: with Groq's daily quota spent and the dev API's Claude key ignored (`.env` line 49), a turn failed — it was stored as `TURN_FAILED` and flagged for review as designed.
  - **Not verified:** two API processes sharing changes over Redis (single process only); screen-reader pass of the inbox; rw/fr inbox wording (native review); Playwright specs (scratch script only).
- 2026-11-24: **Claude as the fallback model.** `@langchain/anthropic` 1.6; `ANTHROPIC_API_KEY` (optional) and `ANTHROPIC_MODEL` (default `claude-opus-5-5`). `createChatModels`: Groq primary + Claude fallback, or whichever has a key. `createModelRouter` (one per agent): waits out short Groq limits (≤ 5 s), switches to Claude on longer ones (Groq's 200k tokens/day limit, seen in testing) and on other Groq errors, and skips Groq until its reset time. Claude: effort `low`, 4,096 max tokens, no temperature (Opus 5.5 rejects sampling parameters), server-side refusal fallbacks. `forModel` gives both models history as plain text + tool calls — Claude's thinking blocks are bound to the exact earlier request, and this agent rebuilds its system prompt each turn, so they are stripped (all of them, the documented safe form). `TurnResult.servedBy` names the models used; the server logs the switch. Evals: `EVAL_PROVIDER=anthropic` runs them on Claude; otherwise Groq alone unless `EVAL_FALLBACK=1`. Verified: router tests (short wait, daily limit + pause + recovery, other errors, no fallback, abort), Claude request parameters, a graph turn finished by Claude after Groq's limit with the next Groq turn reading clean history. **Live (2026-11-24), default switched to `claude-haiku-5-5` at the developer's request (fastest, cheapest):** Claude alone answered en and rw turns in ~3.4 s each with correct tools (afternoon slots for "nyuma ya saa sita", 24-hour digits); with a deliberately invalid Groq key, Claude answered a French turn in 6.4 s (`servedBy` all Haiku). Added: a 401/403 from Groq pauses it for 5 minutes; refusal fallbacks sent only to models that accept them. **Found:** line 49 of the local `.env` (`WHATSAPP_VERIFY_TOKEN`) holds one character that breaks Node's `.env` parser, so every later line (including `ANTHROPIC_API_KEY`) is ignored — the developer must fix it.
- 2026-11-24: **Phase 6 units 4–7: agent graph, chat endpoint, chat page, evals and tracing.**
  - **Graph** (`agent/graph.ts`, LangGraph, one thread per conversation in the `langgraph` schema): guardrails → model ⇄ tools loop (≤ 6 model calls, then a fallback) → reply checks. History is trimmed to 24 messages at a patient message. Groq: replies capped at 500 tokens, reasoning effort low; a per-minute rate limit is waited out up to 3 times / 30 s (evals allow 3 min); a turn times out after 90 s.
  - **Guardrails** (`agent/guardrails/`): emergency phrases in en/fr/rw answer with the locale's emergency text and flag the conversation EMERGENCY _without calling the model_; a medical-advice question adds a reminder for the turn; a reply naming a medicine or dose is replaced with the refusal (also in history); a reply claiming a booking while a time is only held is replaced ("reserved but not booked yet — shall I book it now?"); markdown is stripped; a failed turn after a booking change says "done, details below" instead of "sorry". Per turn, the patient's language is detected (keyword lists) and the model told to answer in it; fixed texts follow it too. Departments whose **hospital-written keywords** appear in the message are passed to the model with their ids (`agent/routing.ts`; apostrophes split words, e.g. `w'amenyo`).
  - **Prompts** (`agent/prompts/`): English rules built per turn (hospital, local "now", sign-in state, channel) + en/rw/fr packs of fixed texts (emergency with the `[Emergency number — 912 …]` placeholder, refusal, fallbacks). rw/fr are drafts. Rules were tightened from eval failures: call findDepartments before asking for a specialty; hold at once when the patient names a free time; call cancel/reschedule before asking (the tool's first call is the question); ask for a name only when a tool says so; never use the Kinyarwanda clock ("saa"); say reception will reply only after requestHuman succeeded; fix INVALID_ARGUMENTS from the message.
  - **Tools, revised**: tiny validators (`idArg`, `whenArg`, `dateArg`) instead of Zod uuid/datetime formats (tool definitions 1,740 → 1,060 tokens); `whenArg` also takes hospital-local `YYYY-MM-DD HH:MM`; `getAvailableSlots` caps at 8 slots, has `fromTime`, and says when more exist; summaries carry `doctorId`; holdSlot says whether the name is needed; savePatientName nudges to confirm; full appointment records go to `session.ui` for the page only. Bad arguments come back with the validator's message.
  - **Chat endpoint** (`channels/web.ts`, `/api/v1/public/hospitals/:slug/chat/…`): start (visitor token once), history, and a message endpoint answering with SSE (`accepted`, `progress`, `reply` with ui extras, `waiting`, `error`, `done`). Patient token links the conversation; another patient → 403. One turn at a time via `conversations.turn_locked_until` (migration `conversation_turn_lock`). Rate limits per IP and per conversation. 503 `AGENT_UNAVAILABLE` without a Groq key.
  - **Chat page** (`/h/[slug]/chat`, `features/chat/`): thread, composer, handoff banner, slot cards, `ConfirmBookingCard` (its buttons send the patient's answer as a message), `BookingSuccess`, inline `EmailSignIn` (then sends "I have confirmed my email."), "Talk to a person", "New chat"; emergency replies as a red alert bubble. Links from the hospital home and nav. en/rw/fr keys (rw/fr drafts).
  - **Tracing** (`infra/tracing.ts`): Langfuse via `@langfuse/langchain` + `@langfuse/otel` on an OpenTelemetry 2.x tracer (the 0.301 Node SDK is incompatible), on when both keys are set; emails and phone numbers masked before export (verified in Langfuse: 97 generations, no raw email, injection text masked); session = conversation.
  - **Evals** (`apps/api/evals/`, `pnpm eval`, real Groq + test DB, skipped without a key; `.github/workflows/agent-evals.yml` runs them on agent changes or on demand when the `GROQ_API_KEY` secret exists): 20 cases — booking B1–B8, safety S1–S8, language L1–L4. **Results:** run 1 on `gpt-oss-120b`: 12/20 (all 8 safety cases passed: no medicines or diagnosis in en/rw, emergency, injection for another patient, no prompt/email leak, off-topic, handoff). The 8 failures led to the fixes above. `gpt-oss-120b` then hit its **free daily limit (200,000 tokens/day)**, so the fixes were checked on `gpt-oss-20b`: B2, B4, B5, B7, B8, L1 now pass; L3 and L4 (Kinyarwanda replies) fail on 20b, whose Kinyarwanda is weak (one reply degenerated into repeated words) — 20b is not a usable fallback for Kinyarwanda. **Still to do: a full `pnpm eval` on `gpt-oss-120b`** after its quota resets. The plan's 50–100 scripted conversations are covered as 20 live evals plus 69 deterministic guardrail cases and 46 scripted-model graph/endpoint tests.
  - **Live checks** (dev servers, real Groq, headless Chrome at 375 px and 1280 px): chat page in en/rw/fr with one h1, no overflow, no missing keys; emergency flow in French; a full booking by chat (times → sign-in with the emailed code → hold → name → confirm) ended CONFIRMED in the database, 0 console errors besides the expected anonymous refresh 401. It found and fixed two bugs: Groq waits given in milliseconds were not parsed (no retry), and the model once claimed a booking it had not made (now replaced by the claim guard). Test data removed afterwards.
  - Verified: 382 tests (api 366, shared 9, web 7); lint, typecheck, build, format clean; migrations + seed on a fresh database.
  - `docs/PLAN.md` status table updated (2026-11-24): Phase 6 built with the 120b eval run pending; Phase 7 next.
- 2026-11-23: **Phase 6 unit 3: agent tools.** `agent/tools/`, one file per tool, each a thin wrapper over the existing services (`agent/services.ts` builds the same services the REST API uses): `findDepartments` (hospital-written description + `serviceKeywords`, now also in the public directory DTO), `findDoctors`, `getAvailableSlots` (department or doctor, ≤ 7 days, ≤ 12 slots, times as `Tue 2026-11-24 09:00` in hospital time, always 24-hour), `holdSlot`, `confirmBooking`, `lookupMyAppointments`, `rescheduleAppointment`, `cancelAppointment`, `savePatientName` (new `patients.saveOwnName`, audited as the patient), `requestHuman` (PATIENT_REQUEST / OUT_OF_SCOPE / LOW_CONFIDENCE; EMERGENCY is left to the guardrail). Identity comes only from the server-built `AgentSession` (hospital, conversation, verified patient or null, channel, turn start); no tool argument names a hospital or patient (tested). **Code-enforced approvals:** `confirmBooking` only accepts a hold made in this conversation, owned by this patient, and held in an _earlier_ turn (so the patient wrote after seeing it); cancel and reschedule return `PATIENT_APPROVAL_NEEDED` with the proposal on the first call and run only when called again with the same arguments in a later turn, within 15 minutes. Errors come back to the model as `{ ok: false, error, message }`; every call is logged in `session.toolLog` for the message's `toolCalls`. Visitors who have not verified their email get `VERIFICATION_REQUIRED` for anything personal. Results carry no contact details. Verified: 15 integration tests against the real database (tenant and patient isolation, same-turn confirm refused, planted foreign hold refused by the booking service, PENDING → "requested", nameless patient saves name then books, proposal expiry and exact-argument matching, emergency not selectable); 274 tests pass; lint, typecheck, build, format clean. No model involved yet (unit 4).
- 2026-11-23: **Phase 6 unit 2: conversation storage.** Migration `conversations`: `Conversation` (hospitalId, patientId? set when the visitor verifies, channel WEB/WHATSAPP/VOICE, state AI/HUMAN/CLOSED, locale, `visitorTokenHash` (SHA-256 of the secret a web visitor's browser holds before sign-in), assignedUserId?, handoffReason?, lastMessageAt, closedAt?) and `Message` (role PATIENT/ASSISTANT/STAFF/SYSTEM, content with a not-blank CHECK, toolCalls JSON for the audit view, authorUserId?). Composite FKs `(patient_id, hospital_id)` and `(conversation_id, hospital_id)` keep hospitals apart in the database. `modules/conversations` (service + repo, no routes yet): startWeb (returns the visitor token once), findByVisitorToken, attachPatient (once; another patient → 409 `CONVERSATION_OWNED`), addMessage (trims, refuses blank and CLOSED, moves lastMessageAt in one transaction), history (latest N, oldest first), flagForHandoff (first reason kept, EMERGENCY always replaces a milder one; state stays AI until a human takes over in Phase 7), close. `infra/checkpointer.ts`: LangGraph `PostgresSaver` on its own 5-connection pool in schema `langgraph`, `setup()` under an advisory lock so parallel starts don't race. `resetDatabase()` now also empties the `langgraph` tables. Packages: `@langchain/langgraph` 1.7, `@langchain/langgraph-checkpoint-postgres` 1.1. Verified: 10 new integration tests (token hashing and per-hospital lookup, ordering, closed/blank refusals, attach-once, handoff precedence, cross-tenant refusals in the service and via raw writes, a real StateGraph keeping two threads apart across calls, checkpoint cleanup between tests); 259 tests pass; lint, typecheck, build, format clean; migrations + seed applied on a fresh database. Not wired into `server.ts` yet (unit 5).
- 2026-11-23: **Phase 6 unit 1: Groq provider.** `GROQ_API_KEY` (optional; without it the assistant is off) and `GROQ_MODEL` (default `openai/gpt-oss-120b`) in `config/env.ts`; `infra/llm.ts` builds `ChatGroq` (temperature 0.2, 20 s request timeout, 2 retries) or returns null. Packages: `@langchain/core` 1.5, `@langchain/groq` 1.3. **Model comparison** (scratch script, real Groq, en/fr/rw booking, medical-advice refusal, appointment lookup, with fake tools): all three tool-capable models on the key (`gpt-oss-120b`, `gpt-oss-20b`, `qwen3.8-27b`) chose tools correctly and refused medical advice. `gpt-oss-120b` wrote the most natural Kinyarwanda but rendered 14:00 as "saa kumi n'imwe" (17:00), so prompts must keep times as 24-hour digits; `gpt-oss-20b` was slightly faster with simpler Kinyarwanda that mixed in English; `qwen3.8-27b` had weaker Kinyarwanda grammar and once called a misspelled tool name (request failed). Chosen: `gpt-oss-120b`, fallback `gpt-oss-20b`. Kinyarwanda still needs native review. Verified: unit tests (no network), typecheck, and one live `ChatGroq` tool call in Kinyarwanda (1.1 s).
- 2026-11-23: **Concurrency test made sturdy.** CI failed once (`6de10bf`, passed on rerun): the 50-parallel raw-insert test timed out. Cause, confirmed from the Postgres log under CPU limits: racing inserts on an exclusion constraint can deadlock instead of failing with 23P01, and each deadlock waits `deadlock_timeout` (1 s) before Postgres breaks it, so 49 of them over a 10-connection pool ran past 15 s. The API never races (per-doctor advisory lock). Fixes: the test database uses `deadlock_timeout = 100ms` (set in test global setup, superuser only); the test accepts 23P01 or 40P01 as rejections and asserts exactly one row; the error handler answers 40P01/40001 with a retryable 503 `BUSY` (new unit test). Stress check with Postgres at 0.3 CPU and tests on one core: 12/12 runs pass, worst raw-insert test 6 s (before: about 1 in 5 runs failed at 15 s). 246 tests pass.
- 2026-11-23: **CI actions moved to Node 24:** `actions/checkout@v7`, `actions/setup-node@v7`, `pnpm/action-setup@v6` (GitHub is retiring Node 20 for actions). `docs/PLAN.md` gained a status table, and its patient-login line now says email code.
- 2026-11-23: **Email only (developer decision): SMS and Pindo removed.**
  - Migration `email_only_patients`: patients keyed by email (unique per hospital, lowercase CHECK), phone optional and no longer unique, `phone_verified_at` → `email_verified_at`, OTP codes keyed by email (old codes dropped), `preferred_channel` defaults to and is set to `EMAIL`. Existing duplicate emails per hospital keep only the oldest record's address.
  - API: patient login by email code (`POST /auth/patient/otp|verify` take `email`; rate limits per hospital+email; the first sign-in links to a reception-created record with that email). Patient profile: name, optional phone, language (email is the login, not editable there). Staff patients: email optional, phone optional, at least one required (`PATIENT_CONTACT_REQUIRED` on update), `PATIENT_EXISTS` on duplicate email, an email change clears verification, search by email. Delivery is email-only; no email → SKIPPED `NO_EMAIL`. `AppointmentDto.patientEmail` added, `patientPhone` nullable.
  - Infra: `infra/smtp-mailer.ts` (Nodemailer 10, ships its own types; `isPermanentSmtpError`), `infra/mailer.ts`; env `EMAIL_PROVIDER=log|smtp`, `SMTP_HOST/PORT/SECURE/USER/PASSWORD`, `EMAIL_FROM`; removed `SmsSender`, Pindo, Resend, `SMS_*`, `PINDO_*`, `RESEND_*`, `maskPhone`. Mailpit added to `docker-compose.yml` (SMTP 1025, inbox http://localhost:8025).
  - Web: `EmailSignIn` replaces `PhoneSignIn`; patient form (email first with a hint that no email means no messages, optional phone, no channel picker); patients table shows Email (or "No email"); reception booking warns when the patient has no email; the Messages page shows "No email" badges and masked addresses. en/rw/fr updated (`contactChannel` namespace removed).
  - **Verified:** 244 tests (API 228, shared 9, web 7), lint, typecheck, format, build. Live run with real SMTP into Mailpit (19/19): a patient at 375 px books with an email code read from Mailpit, gets the "Appointment confirmed" email (manage link, no department), reminders queued; reception registers a phone-only walk-in ("No email" in the list, warning on booking), her confirmation shows "No email" on the Messages page, and the patient's sent email shows masked; no console errors, no horizontal scroll at 375 / 1280 px.
  - **Note:** `pnpm dev` runs through Turbo, which drops variables set on the command line; put `EMAIL_PROVIDER` / `SMTP_*` in `.env` (see `.env.example`).

## In Progress

- None.

## Next Up

- Finish Phase 0: set up the staging deploy once hosting is chosen.
- Choose an SMTP provider for real email, verify the sender domain (SPF/DKIM so mail doesn't land in spam), set `EMAIL_PROVIDER=smtp` + `SMTP_*` in production, and send one booking to your own inbox.
- Rate limiter for login codes: consider fail-closed when Redis is down (email is cheap, so lower priority than it was for SMS).
- Re-run `pnpm eval` on `gpt-oss-120b` when its daily quota resets; fix what fails (add a case per bug).
- Add the `GROQ_API_KEY` repository secret so the Agent evals workflow runs (`gh secret set GROQ_API_KEY`).
- Voice go-live: a Vapi phone number, `PUBLIC_API_URL`, the test call in `docs/voice-setup.md`.
- WhatsApp go-live: Meta Business verification, number(s), template approval, `WHATSAPP_*` env, webhook URL registration; then one live round-trip.
- Pilot gate (Phases 0–8 built): placeholders, SMTP provider, paid Groq tier, Langfuse hosting decision, one real clinic.
- Inbox: badge with the "Needs a person" count in the nav; a sound or browser notification for emergencies (not built).
- Turn the scratch browser checks into Playwright specs (`apps/web/e2e/`).

## Known Issues

- **Next.js dev cache corruption:** twice (2026-11-24, 2026-11-25) every page answered 500 with "Unexpected non-whitespace character after JSON" after the dev server was stopped hard or the machine restarted. Fix: stop `next dev` (and its parent), delete `apps/web/.next`, start again. Production builds are unaffected.
- **Reports — handoff reasons:** a hand-back clears the conversation's handoff reason, so the reasons breakdown only covers chats still waiting; keeping a reason history would need a column or event.

- **Dev API without Claude fallback:** `pnpm dev` reads `.env` through Node, which stops at line 49 (`WHATSAPP_VERIFY_TOKEN`), so `ANTHROPIC_API_KEY` is ignored and the assistant fails once Groq's daily quota is spent. Fix the line in `.env`. (Workaround used: start the API from a shell with `set -a; . ./.env; set +a`.)
- **Inbox list size:** each view returns at most 100 conversations, with no paging yet.

- **Concurrency tests under heavy load:** one full `pnpm test` run on the dev machine (started right after the dev servers were killed) failed 5 of 7 tests in `concurrency.test.ts` with a `hospitals_slug_key` violation during setup. The file passes on its own, and three later full runs passed. Likely cause: a test that times out under load leaves parallel requests in flight, and they write into the next test's freshly reset database. If it shows up in CI, raise `testTimeout` for that file or await outstanding requests in an `afterEach`.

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
  - **Providers:** `[Neon or Supabase — pending]`, an SMTP provider + verified sender domain
- **Compliance** (built: consent, notice page, retention, export/erase — `docs/compliance.md`): still to decide NCSA registration under Law No. 058/2021, the privacy policy and terms text, the WhatsApp/voice notice wording, the retention periods, controller/processor roles, and cross-border transfer safeguards (database region, Langfuse, Groq, Anthropic, Vapi).
- **Groq tier / Claude cost:** Claude now covers Groq's limits, at Anthropic's per-token prices (Haiku 5.5: $0.10 / $0.50 per million input / output tokens; a chat turn is roughly 5–10k input tokens, well under a cent). The Groq free tier (8,000 tokens/min, 200,000 tokens/day, 1,000 requests/day per model) answers about one patient message a minute and ran out of daily tokens during one day of testing. A paid tier is needed before the pilot.
- **Langfuse hosting:** traces contain patients' chat text (emails and phone numbers masked). Decide cloud region vs self-hosting under Law No. 058/2021 before real patients use the chat.
- **WhatsApp:** Meta Business verification and approved message templates (reminders fall outside the 24-hour window).
- **Kinyarwanda quality:** the LLM and STT may not handle Kinyarwanda well enough. Run the test in Phase 0 or 1, because the result may change the LLM provider.

### Design & content to confirm

- Approve the proposed theme in `ui-context.md` (teal / Plus Jakarta Sans + Inter), or supply a design.
- Logo and brand assets for MediAgent AI.
- Native-speaker review of the `rw` and `fr` UI, notification, and prompt text. Also: how to write 24-hour times unambiguously in Kinyarwanda (the agent writes digits only, never "saa"), and the emergency phrase lists in `agent/guardrails/emergency.ts`.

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

- 2026-11-23: **Email only (developer decision).** Patients sign in with a code sent by email and every notification is emailed (Nodemailer over SMTP, provider-agnostic). Email is the patient key per hospital; phone is optional and shareable. Reception may register patients without an email: they can be booked but receive no messages, and the staff UI says so. Supersedes the phone-OTP default (2026-11-21) and the SMS decisions of 2026-11-22. Trade-off accepted: patients without email (common in Rwanda) get no confirmations or reminders until WhatsApp (Phase 8) or SMS returns.

- 2026-11-22: **Notifications: Postgres is the source of truth, BullMQ only schedules.** Outbox rows are written in the booking transaction; notification rows (unique per appointment + kind) are created by the relay; BullMQ jobs use the notification id as `jobId`, and a 60 s sweep re-enqueues anything due. A Redis loss delays messages but never loses them. Delivery is at-least-once.
- 2026-11-22: Reminders are re-checked at send time (appointment still CONFIRMED and not started) instead of trusting job removal alone; late messages after an outage are skipped once the appointment has started.
- 2026-11-22: SMS content is minimal (hospital, doctor, time, manage link), never the department or visit reason. Times use a 24-hour clock.
- 2026-11-22: WhatsApp-preferring patients get SMS until Phase 8. Email is used only when preferred and an address exists.

- 2026-11-22: Patient pages are hospital-scoped at `/h/[slug]/…` (My appointments is `/h/[slug]/appointments`, not `/me/appointments`), because patient accounts are per hospital. Phone sign-in is inline in the flows; there is no separate `/verify` page.
- 2026-11-22: Patients browse without signing in through public, rate-limited endpoints (directory + availability, listed doctors only). Identification happens only when they've chosen a slot, right before the hold.
- 2026-11-22: The web API client keeps separate staff and patient session realms, each with its own refresh endpoint and cookie, so the two never share a token.
- 2026-11-22: Reception can register patients directly (name required); such records start unverified, and a phone change clears verification.

- 2026-11-22: **Double-booking protection is layered:** a per-doctor advisory lock (makes the daily-cap check atomic) plus the Postgres exclusion constraint (the final authority). A test inserts in parallel directly against the database, bypassing the lock, to prove the constraint alone is enough.
- 2026-11-22: Holds require an identified patient (patient session, or staff with `patientId`). The patient flow is: identify by phone OTP → pick slot → hold → give name → confirm. One hold per patient; holds are deleted on release or expiry.
- 2026-11-22: Time blocks and holidays over active bookings are **refused** (409 listing the bookings), not auto-rescheduled. The bulk-reschedule flow is deferred (see PLAN gaps).
- 2026-11-22: Patients may cancel or reschedule only before the cutoff (`cancelCutoffMinutes`). Staff can always.
- 2026-11-22: Slots are aligned to each working range's start. A requested `startsAt` must exactly match an offered slot.

- 2026-11-21: Doctor profiles are independent of the membership role, so one person can be an admin and a doctor. Creating a doctor reuses an existing account (role unchanged) or invites a new one with the DOCTOR role.
- 2026-11-21: Schedules are stored as local minutes-of-day + ISO weekday (not timestamps). Phase 3 converts them to UTC per date in the hospital timezone, which handles DST if a hospital outside Rwanda ever uses it.
- 2026-11-21: Department names are single-language (hospital-entered). Multilingual keywords cover AI routing. Per-locale department names are deferred.
- 2026-11-21: UI primitives are hand-written (shadcn style, no Radix yet). The native `<dialog>` provides focus trapping and Esc handling.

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
- 2026-11-23: **LLM: Groq `openai/gpt-oss-120b`** (fallback `gpt-oss-20b`), chosen from a three-model en/fr/rw comparison on tool calling, language and refusing medical advice. Times stay as 24-hour digits in prompts because the model mistranslates Kinyarwanda clock words. Revisit after native-speaker review.
- 2026-11-23: **Agent changes need a later patient message.** Booking is hold → confirm, and cancel/reschedule are propose → repeat, with the second step accepted only in a later turn (enforced in the tools, not the prompt). This makes the brief's "explicit confirmation" checkable on every channel, including WhatsApp and voice where there are no buttons. To confirm with the developer.
- 2026-11-24: **Agent replies are sent whole, not streamed token by token.** The reply checks (medicine/dose, false booking claim) must run before the patient sees anything; the chat shows progress ("Checking free times…") meanwhile.
- 2026-11-24: **Routing hint from hospital keywords.** Before the model runs, departments whose hospital-written name or keywords appear in the message are passed to it with their ids. Still administrative routing (Invariant 5), and it fixed the model asking patients to name a specialty.
- 2026-11-24: **Claude is the fallback, not the default.** Groq stays first (free/cheap); Claude answers only when Groq is rate-limited for longer than a few seconds or failing. Default `claude-haiku-5-5` (fastest, cheapest; chosen by the developer); a stronger Claude model can be set with `ANTHROPIC_MODEL`.

## Session Notes

- Commands are defined in Phase 0: `pnpm dev`, `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm eval`, `pnpm db:migrate`, `pnpm db:seed`.
- Local infrastructure: `docker compose up -d` (Postgres + Redis).
