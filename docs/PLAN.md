# MediAgent AI — Phased Build Plan

An AI-powered appointment booking and patient communication platform for hospitals, clinics, and independent doctors. Patients book, reschedule, and cancel through web chat, WhatsApp, or voice. The AI handles **administrative scheduling only** — it never diagnoses, prescribes, or decides treatment.

## Status (2026-11-24)

| Phase                        | Status                                               |
| ---------------------------- | ---------------------------------------------------- |
| 0 · Foundations              | 🟡 Done except the staging deploy                    |
| 1 · Data, auth, tenancy      | ✅ Done                                              |
| 2 · Hospital & doctor config | ✅ Done                                              |
| 3 · Scheduling engine        | ✅ Done                                              |
| 4 · Booking without AI       | ✅ Done                                              |
| 5 · Notifications            | ✅ Done (email only)                                 |
| 6 · AI agent (web chat)      | ✅ Built; full eval run on gpt-oss-120b pending      |
| 7 · Handoff & monitoring     | ✅ Built (2026-11-24)                                |
| 8 · WhatsApp                 | ✅ Built (2026-11-24) with fakes; Meta setup pending |
| 9 · Voice (Vapi)             | ✅ Built (2026-11-24); first real call pending       |
| 10 · Reports                 | ✅ Built (2026-11-25)                                |
| 11 · Hardening & compliance  | ✅ Built (2026-11-25); legal texts pending           |
| 12                           | Not started                                          |

Day-to-day detail lives in `context/progress-tracker.md`.

## Guiding principle

**Build the booking engine first, the AI last.** The AI is just another client of the booking API — same as the web form or a receptionist. If booking works without AI, adding the agent is mostly wiring.

All channels go through **one** channel-agnostic agent core that calls **one** booking service:

```
Web chat ─┐
WhatsApp ─┼─► Channel adapters ─► LangGraph agent ─► Tools (Zod-validated) ─► Booking service ─► PostgreSQL
Vapi voice┘                              │                                           ▲
                                         └──► Human handoff ◄── Receptionist UI ─────┘
```

---

## Phase 0 — Foundations (~1 week)

- Monorepo (pnpm workspaces / Turborepo): `apps/web` (Next.js), `apps/api` (Express), `packages/db` (Prisma), `packages/shared` (Zod schemas + types shared by frontend, API, and agent tools)
- Docker Compose (Postgres + Redis), ESLint/Prettier, env validation, GitHub Actions CI (lint, typecheck, test)
- Deploy a "hello world" to staging now, not at the end
- Write the ERD and an architecture decisions log
- **Done when:** push to main → CI green → staging deploy.

## Phase 1 — Data model, auth, multi-tenancy

- Prisma schema: Organization (hospital), User, Role, Department, Doctor, Patient, Appointment, AuditLog
- Every tenant-owned table has `hospitalId`; enforce via Prisma extension or Postgres RLS so one hospital can never see another's data
- Argon2 hashing, JWT access + rotating refresh tokens (httpOnly cookies), RBAC + organization-scope middleware, password reset, email verification
- Patients authenticate with a **one-time code sent by email**, not passwords. It was phone OTP first; switched to email when SMS was dropped (2026-11-23). WhatsApp/voice will identify patients by phone (Phase 8/9)
- Roles: SaaS Super Admin, Hospital Admin, Receptionist, Doctor, Patient
- **Done when:** tests prove a Hospital A doctor gets 403 on Hospital B data.

## Phase 2 — Hospital & doctor configuration (admin dashboard)

- Hospital profile, departments, operating hours, holidays
- Doctor profiles: working hours, breaks, appointment duration, max daily bookings, minimum booking notice, blocked periods
- Booking policies: doctor approval required?, cancellation cutoff, booking horizon
- Hospital-written department descriptions and service keywords — the AI routes using these, keeping routing administrative, not diagnostic
- **Done when:** an admin can fully set up a clinic from the dashboard.

## Phase 3 — Scheduling engine (the most important phase)

- Deterministic `getAvailableSlots(doctorId, dateRange)`: working hours − breaks − blocks − holidays − existing bookings, applying notice and daily caps
- **DB-level double-booking protection:** Postgres exclusion constraint on `(doctor_id, tstzrange(start, end))` for active statuses using `btree_gist` (raw SQL migration — Prisma can't express it)
- Slot holds: `HELD` status with `expiresAt` (~5 min) during confirmation; cleanup job for expired holds
- Status state machine: `HELD → PENDING → CONFIRMED → COMPLETED | NO_SHOW | CANCELLED`, with per-role transition rules
- Reschedule as one transaction (hold new → release old); appointment history table; idempotency keys on booking requests
- Store UTC, display in `Africa/Kigali`
- **Done when:** a test firing 50 concurrent bookings at the same slot yields exactly 1 success.

## Phase 4 — Booking without AI (web)

- Patient: department → doctor → slot → email code verify → confirm; appointment history
- Doctor dashboard: daily schedule, approve/reject, block time, change status
- Receptionist: book/edit on behalf of patients, patient search
- **Done when:** a clinic could actually run on this with zero AI.

## Phase 5 — Notifications

- Redis + BullMQ; booking emits an event after commit (outbox pattern) → worker sends
- Email via Nodemailer over SMTP (any provider). SMS was built with Pindo, then dropped for email-only (2026-11-23)
- Reminders at 24h and 1h as delayed jobs, cancelled/rescheduled when the appointment changes
- Retries, dead-letter queue, notification log
- **Done when:** killing the email server doesn't affect bookings, and reminders still go out after recovery.

## Phase 6 — AI agent (web chat)

- LangGraph agent with controlled tools: `findDepartments`, `findDoctors`, `getAvailableSlots`, `holdSlot`, `confirmBooking`, `lookupMyAppointments`, `reschedule`, `cancel`, `requestHuman`
- **Confirmation enforced in code, not prompt:** `holdSlot` returns a hold ID; `confirmBooking` only accepts a valid hold owned by this patient
- Patient identity comes from the session, never from LLM-supplied arguments (prompt-injection protection)
- Guardrails: no diagnosis or medical advice; emergency-language detection → direct to emergency care (SAMU 912); handoff on low confidence or out-of-scope requests
- Conversation state in Postgres (LangGraph checkpointer); tracing with LangSmith or Langfuse
- Eval set of 50–100 scripted conversations (happy paths, ambiguity, injection attempts, emergencies) run in CI
- **Done when:** evals pass and the agent cannot book without explicit confirmation.

## Phase 7 — Human handoff & AI monitoring

- Receptionist inbox with live conversations (WebSocket/SSE), "take over" (pauses AI) and "hand back"
- Handoff reasons, tool-call audit log, flagged conversations for review
- **Done when:** a receptionist can step into a live chat seamlessly.

> **Phases 0–7 = complete MVP.** Pilot with one real clinic here.

## Phase 8 — WhatsApp channel

- Cloud API webhook adapter → same agent core; sessions keyed by phone number
- **24-hour rule:** outside the 24h window only pre-approved template messages can be sent — reminders need templates; submit them early
- Meta Business verification can take weeks — start the paperwork now, before Phase 8 begins
- WhatsApp also brings back a non-email channel for patients reception registered without an email

## Phase 9 — Voice channel (Vapi)

- Vapi → your agent via webhook / custom LLM endpoint; shorter voice-friendly responses, slot read-back, phone capture
- Vapi includes TTS; ElevenLabs is optional as a voice provider inside Vapi
- Test Kinyarwanda STT quality early

## Phase 10 — Reports & analytics

- Bookings by channel, AI resolution vs handoff rate, no-show rate, doctor utilization, peak hours, reminder effectiveness

## Phase 11 — Hardening & compliance

- Rate limiting, input validation everywhere, audit logs, backups + tested restore, Sentry, uptime monitoring, load testing
- Rwanda data protection law (Law No. 058/2021): consent capture, data minimization, retention rules, possible NCSA registration as data controller/processor

## Phase 12 — SaaS layer

- Super admin console, self-serve sign-up and onboarding wizard, subscription plans and limits, billing (card subscriptions through Dodo Payments; Paypack mobile money was built first and replaced on 2026-11-27). Built 2026-11-25; see `docs/billing.md`.

---

## Gaps to resolve

1. **Language:** Kinyarwanda / English / French. Groq-hosted models and most STT engines are weak in Kinyarwanda — test in week one; it may decide the LLM choice.
2. **Patient identity across channels:** one patient record across web/WhatsApp/phone. Web uses email + code (decided 2026-11-23); WhatsApp/voice (Phase 8/9) will need to link a phone to that record.
3. **Emergency handling:** mandatory for any health-facing AI.
4. **Approval flow vs "Booked":** if doctor approval is required, the AI must say "requested", not "confirmed", and notify on approval.
5. **Waitlist & no-show policy:** what happens when no slots exist or a patient repeatedly no-shows.
6. **Doctor cancels a whole day:** bulk rescheduling flow with patient notifications.
7. **Testing strategy:** unit tests for availability, concurrency tests for booking, agent evals, Playwright E2E for core flows.

## Rough timeline (solo, part-time)

| Phases                                             | Estimate       |
| -------------------------------------------------- | -------------- |
| 0–3                                                | ~5–6 weeks     |
| 4–5                                                | ~3 weeks       |
| 6–7                                                | ~4 weeks       |
| **MVP**                                            | **~3 months**  |
| 8–12 (WhatsApp, voice, analytics, hardening, SaaS) | ~2 more months |
