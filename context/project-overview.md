# MediAgent AI — Multi-tenant Web App + AI Booking Agent

## Overview

Hospitals, clinics, and independent doctors in Rwanda lose time and patients to phone-based scheduling: patients call repeatedly to find available doctors, receptionists juggle schedules by hand, slots get double-booked, patients forget appointments, and nobody answers outside working hours.

MediAgent AI is a SaaS platform where each hospital gets its own workspace. Patients book, reschedule, and cancel appointments by talking to an AI assistant on the web, WhatsApp, or a phone call, in English, Kinyarwanda, or French. Doctors manage their availability, and receptionists monitor the assistant and take over conversations when needed. The target is a real product, piloted with one clinic after the MVP.

Core rule, from the brief: **"The AI should handle administrative scheduling, not diagnose diseases, prescribe medication, or independently decide what medical treatment a patient needs."**

Tagline: **"[Tagline to confirm]"**

## Source Material

- **Brief:** `source-material/project-brief.md`. The source of truth for features, users, and constraints.
- **Plan:** `docs/PLAN.md`. The source of truth for phase order and "done when" criteria.
- **Design:** none yet. A theme is proposed in `ui-context.md` and awaits approval.
- When the brief and the plan disagree on scope, the brief wins. When they disagree on order or engineering approach, the plan wins. For anything else, ask.

## Goals

1. Patients can book, reschedule, or cancel without a phone call to the hospital, at any hour.
2. No slot is ever double-booked. PostgreSQL decides whether a booking succeeds.
3. Patients get confirmations and reminders (24 hours and 1 hour before) on their preferred channel.
4. Requests that are complicated or medical go to a human receptionist, with no dead ends.
5. One booking engine serves every channel (web form, web chat, WhatsApp, voice, receptionist).
6. Works in English, Kinyarwanda, and French, and on low-end Android phones over slow networks.
7. Patient data handling follows Rwanda's data protection law (Law No. 058/2021).

## Core User Flows

**Patient books via AI (any channel)**

1. The patient opens the hospital's chat page or WhatsApp, or calls the voice line.
2. They describe what they need ("heart specialist, tomorrow morning").
3. The assistant maps the request to a department using the hospital's own department descriptions, then lists available slots.
4. The patient picks a slot. It is held for about 5 minutes.
5. The patient gives their name and email address, verified by a one-time code sent by email.
6. The assistant shows a summary and asks for explicit confirmation.
7. The booking is committed as `CONFIRMED`, or as `PENDING` if the doctor must approve. A confirmation is queued and reminders are scheduled.

**Receptionist takes over**

1. The assistant flags a conversation (out of scope, low confidence, emergency language, or the patient asks for a human).
2. It appears in the receptionist inbox. The receptionist clicks "Take over" and the AI pauses.
3. The receptionist resolves the request, using the same booking tools, then hands the conversation back or closes it.

**Doctor manages schedule**

1. The doctor sets working hours, breaks, and blocked dates.
2. They review their daily schedule and approve or reject pending requests.
3. They mark appointments `COMPLETED` or `NO_SHOW`.

## Features

### User roles

SaaS Super Admin · Hospital Admin · Receptionist · Doctor · Patient. Every user except Super Admin is scoped to one hospital.

### Screens

1. **Hospital booking page** (`/h/[slug]`): hospital info, departments, a "Chat with assistant" entry, and a manual booking entry.
2. **AI chat** (`/h/[slug]/chat`): the conversation, slot cards, a confirmation card, and a "talk to a human" option.
3. **Manual booking** (`/h/[slug]/book`): department → doctor → slot → verify → confirm.
4. **Patient email-code verification** (inline in the booking flow).
5. **My appointments** (`/me/appointments`): upcoming and past, with reschedule and cancel.
6. **Staff login, password reset** (`/login`, `/reset-password`).
7. **Admin**: hospital profile, departments, doctors, booking policies, operating hours and holidays, staff, reports.
8. **Reception**: appointments board, patients, live conversation inbox with takeover.
9. **Doctor**: daily schedule, availability editor, blocked periods, pending requests.
10. **Platform** (Phase 12): self-serve hospital sign-up with a setup wizard; plans with limits, paid by card through a Dodo Payments subscription; Super Admin console for hospitals and subscriptions.

### Cross-cutting

- **Multilingual:** `en` (default), `rw`, `fr` across the UI, notifications, and AI replies.
- **Notifications:** booked, rescheduled, cancelled, doctor unavailable, reminders at 24 hours and 1 hour. Sent by email through a queue, or as approved WhatsApp templates to patients who use WhatsApp (SMS was dropped on 2026-11-23).
- **Safety:** no medical advice. Emergency language triggers emergency guidance (`[Emergency number — 912 to confirm with pilot clinic]`) and a handoff to a human.
- **Audit:** every booking change and every AI tool call is logged.

## Scope

### In Scope

- Phases 0–12 in `docs/PLAN.md`. Phases 0–7 are the MVP and the pilot gate.
- Web chat, WhatsApp, and voice channels; email and SMS notifications; analytics; SaaS billing.
- Placeholders for every fact not yet confirmed (pilot clinic data, providers, legal text).

### Out Of Scope (for now)

- Diagnosis, triage scoring, prescriptions, treatment advice.
- Medical records, lab results, clinical notes.
- Native mobile apps (the web app is mobile-first instead).
- Vector search / RAG (availability is relational data).
- Insurance claims, payment for consultations.

## Success Criteria

1. A concurrency test with 50 simultaneous bookings for one slot yields exactly 1 success.
2. The agent cannot create a booking without a valid hold and explicit patient confirmation (covered by evals and tests).
3. A user from Hospital A gets a 403 on any Hospital B resource (covered by tests).
4. Taking the email server down never fails or rolls back a booking, and queued messages send after recovery.
5. The agent eval suite passes in CI, including emergency, injection, and out-of-scope cases.
6. Every screen works at 375 px and 1280 px, in all three languages, with no missing translation keys.
7. `pnpm build`, `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass with zero errors.
8. A pilot clinic runs real bookings for 2 weeks with no double bookings.
