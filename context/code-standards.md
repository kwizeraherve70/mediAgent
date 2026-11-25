# Code Standards

## General

- Keep modules small and single-purpose. Fix root causes rather than layering workarounds.
- Respect the system boundaries and invariants in `architecture-context.md`.
- `pnpm build`, `pnpm lint`, `pnpm typecheck`, and `pnpm test` must pass with zero errors and zero warnings.
- Secrets come from env only, validated in `apps/api/src/config/env.ts`. Never commit `.env*`.

## TypeScript

- `strict: true` everywhere, extending `packages/config/tsconfig.base.json`.
- No `any`. Use `unknown` and narrow it. No non-null `!` except in tests.
- `interface` for object contracts and props. `type` for unions.
- Shared contracts (request/response bodies, statuses, roles) live in `packages/shared`. Infer types from Zod with `z.infer`.
- Use `import type` for type-only imports.

## Backend (Express)

- Each module has `routes.ts → controller.ts → service.ts → repo.ts`. Controllers never import Prisma.
- Every request body, query, and params object is parsed with a Zod schema from `@mediagent/shared`.
- The error shape is `{ error: { code: string, message: string, details?: unknown } }`. Throw `AppError(code, status)` and let one error middleware format it.
- Error codes are `SCREAMING_SNAKE` (`SLOT_UNAVAILABLE`, `HOLD_EXPIRED`, `FORBIDDEN_TENANT`).
- Booking-related writes run in `prisma.$transaction(fn, { maxWait: 10_000, timeout: 15_000 })`. They take the doctor's advisory lock first (`repo.lockDoctor`), re-check the slot with `findSlot` **inside** the transaction, then write. Exclusion violations are detected with `isExclusionViolation()` from `lib/db-errors.ts` (Prisma reports them as P2039 with `originalCode: 23P01`) and mapped to 409 `SLOT_UNAVAILABLE`. The error handler also maps them as a safety net, and maps P2028 (transaction start timeout) to 503 `BUSY`.
- Status changes are compare-and-set (`updateMany where status = from`), checked by `assertTransition()` from `appointments/state-machine.ts`, and always write an `AppointmentEvent`.
- Patient identity for bookings comes from the session (`ctx.actorId`), never from the body. Staff must pass a `patientId` that belongs to the tenant.
- Mutating booking endpoints accept an `Idempotency-Key` header.
- **Notifications go through the outbox.** A change that should notify the patient calls `recordAppointmentEvent(tx, …)` with the change's own transaction client, then `signalOutbox()` after commit (never awaited). No provider call, queue call, or message rendering happens inside a request's booking path. New message kinds need a planner rule, a relevance rule, and templates in all three locales (`templates.test.ts` checks the set).
- Background code depends on the `NotificationQueue` port (`modules/notifications/queue.ts`), never on BullMQ directly; only `infra/queues.ts` and `jobs/workers.ts` import `bullmq`. Queue calls are best effort: Postgres rows are the truth and the sweep repairs the queue.
- Mail adapters throw `DeliveryError` with `permanent` set correctly (`isPermanentSmtpError`: a 5xx refusal or invalid address is permanent; connection, TLS, and auth errors are temporary) and use short SMTP timeouts. Logs and the notification log store masked recipients only.
- Every tenant-scoped service function takes `ctx: TenantContext` (from `getTenant(req)`), and repositories take `hospitalId` as an explicit argument. A `hospitalId` from the request body or query is never trusted.
- Large modules split the service by concern: `<concern>.service.ts` (e.g. `auth/staff.service.ts`, `auth/patient.service.ts`, `auth/session.service.ts`).
- Time comes from the injected `Clock` (`deps.clock()`), never `new Date()` in services, so expiry is testable.
- Secrets and one-time values (refresh tokens, OTPs, reset tokens) are stored only as hashes (`lib/crypto.ts`).
- Personal data never goes to third-party monitoring: Sentry runs with every data-collection category off and scrubbed messages (`infra/sentry.ts`, `lib/sentry-options.ts`); keep it that way when adding integrations.
- Anything that stores new personal data must be covered by retention (`modules/retention`), export and erasure (`modules/patients/rights.ts`).
- Log with the structured logger (pino). Never log OTP codes, tokens, or full email addresses (mask them with `maskEmail`: `j***@example.com`).

## Database (Prisma)

- Models use PascalCase and columns use camelCase in Prisma, mapped to snake_case with `@@map` and `@map`.
- Constraints Prisma can't express (exclusion, partial indexes, `btree_gist`) go in hand-written SQL inside a migration.
- Use `pnpm db:migrate` for development migrations. Never edit an applied migration.
- Seed data (`pnpm db:seed`) uses obviously fake data. The brief's examples (CityCare, Dr. John Doe) are fine here.

## AI agent

- One tool per file in `agent/tools/`, each with a Zod input schema and a short, specific description.
- Tools return structured data (`{ ok: true, data } | { ok: false, code }`). They never return prose and never throw raw errors to the LLM.
- Tools receive `ctx` (hospitalId, patientId, conversationId) from the graph state, never from model arguments.
- System prompts live in `agent/prompts/<locale>.ts`. Guardrails (emergency detection, scope check) live in `agent/guardrails/` and run before the model call.
- Every change to a prompt or tool requires `pnpm eval` to pass. Add an eval case for every bug found.
- Tool arguments use the small validators in `agent/tools/context.ts` (`idArg`, `whenArg` (exact instant or hospital-local `YYYY-MM-DD HH:MM`, resolved with `resolveWhen`), `dateArg`) instead of Zod's uuid/datetime formats: those add long regex patterns to every tool definition, and the model pays for them on each call.
- Tools return `{ ok, ... }` JSON for the model; anything only the page needs (full appointment records for cards) goes in `session.ui`, never in the model's context. Results never include contact details.
- Patient-facing fixed texts (emergency guidance, refusals, fallbacks) live in `agent/prompts/<locale>.ts` packs; the system prompt is built in English by `buildSystemPrompt` and tells the model to reply in the patient's language.
- Tests use `ScriptedChatModel` (`test/scripted-model.ts`) and never call Groq; only `pnpm eval` (`apps/api/evals/`) uses the real model.

## Frontend (Next.js)

- Server Components by default. Add `"use client"` only for interactivity (chat, forms, editors).
- Data fetching goes through `lib/api/client.ts` (`api<T>(path, { method, body })`). Each feature has an `api.ts` of TanStack Query hooks (`useDoctors`, `useSaveSchedule`…), with query keys starting `[resource, hospitalId, …]`. Mutations invalidate or set the affected keys.
- Hospital-scoped hooks get their base path from `useHospitalApi()`. Never build `/hospitals/:id` paths by hand in components.
- Forms use react-hook-form + `zodResolver`, reusing `@mediagent/shared` schemas where the shapes match. Show errors through `useFieldError()` (Zod's English messages are never displayed) and API errors through `useErrorMessage()`.
- Appointment hooks live in `features/appointments/api.ts` and take a `HospitalScope` (`{ hospitalId, base }`): staff pass `useHospitalApi()`, patient pages pass `usePatientSession().scope`. Patients browse with the public hooks in `features/booking/api.ts` (`auth: false`).
- Booking mutations that create something (`holds`, `reschedule`) send an `Idempotency-Key`: one `crypto.randomUUID()` per chosen slot (or per dialog), reused on retry.
- Renders stay pure (`react-hooks/purity`): no `Date.now()` / `new Date()` in render. Use `useNow()` (ticks every minute) or `useSecondsLeft(iso)`, or a lazy `useState(() => …)` initialiser for a fixed value.
- A `<fieldset>` that contains a horizontal scroller needs `min-w-0`: fieldsets default to min-content width and would widen the page (bug found in Phase 4, `SlotPicker`).
- **A `<select>` whose options load asynchronously is registered only after the options exist.** Otherwise the browser falls back to the first option and a save silently overwrites the value (bug found and fixed in Phase 2, `DoctorFields.tsx`).
- Pages that need URL tokens read the `searchParams` promise in the server page and pass a prop down. Don't use `useSearchParams` (it needs a Suspense boundary in Next 16).
- Function components with named exports. `page.tsx` and `layout.tsx` use default exports as Next requires.
- One component per file, and the file name matches the component. The props interface is `<Component>Props`.
- Feature code lives in `features/<feature>/`. Only reusable pieces go in `components/`.

## Internationalization

- Never hardcode visible text. Use `t('area.key')`, including `alt`, `aria-label`, and placeholder text.
- Namespaces: `common`, then one per feature (`booking`, `chat`, `schedule`, `inbox`, `admin`).
- Keys are camelCase. A new key goes into `en.json`, `rw.json`, and `fr.json` in the same change. `src/i18n/messages.test.ts` fails if the key sets differ.
- Use `Link`, `redirect`, `useRouter`, `usePathname` from `@/i18n/navigation`, never from `next/link` or `next/navigation`.
- Statuses and roles are translated through keys (`status.CONFIRMED`) and never displayed as raw enum values.

## Styling

- Tailwind utilities only. No per-component CSS files.
- Use theme tokens only (`bg-brand-700`, `text-ink-muted`, `border-line`). No hex values and no default palette colours.
- New colours go into `globals.css` `@theme` and `ui-context.md` in the same change.
- Mobile first. Write class names in full and use `cn()` for conditional classes.

## Dates and time

- Store times as `timestamptz` UTC. Transport them as ISO 8601 strings.
- Display them through `formatDate()` / `formatTime()` in `lib/`, using the hospital timezone (`Africa/Kigali`) and the current locale.
- Slot math uses date-fns + `@date-fns/tz` in the API. Never use `new Date()` arithmetic on local strings.

## Imports

- Use `@/` for anything outside the current folder. Packages are `@mediagent/*`.
- Order: external packages, blank line, `@mediagent/*`, blank line, `@/`, blank line, relative imports.

## Accessibility

- Use semantic elements. Use `button` for actions and links for navigation.
- One h1 per page. Every control is keyboard reachable with a visible focus style.
- Status is never conveyed by colour alone.

## Testing

- **Unit (Vitest):** availability calculation, the status state machine, guardrails. These sit next to the code as `*.test.ts`.
- **Integration (Vitest + Supertest):** in `apps/api/test/`, against the real `mediagent_test` database. `test/setup/global-setup.ts` creates it and runs `prisma migrate deploy`. Each test calls `resetDatabase()`. Files run serially. Build the app with `createTestApp()`, which uses fakes for email, the queue, time (`clock.advanceSeconds`), and rate limiting.
- **Notification tests:** `test/notifications.test.ts` drives the relay and delivery by hand with `FakeMailer.failure = 'down' | 'reject'` and the test clock (outages, late reminders, cancellations); `test/queue-workers.test.ts` runs the real BullMQ workers against Redis (CI has a Redis service) with a unique key prefix and shrunk backoff.
- **Required tests:** concurrency tests in `test/concurrency.test.ts` (50 parallel holds on one slot → exactly 1 success, raw parallel inserts rejected by the constraint, daily cap under load, confirm and reschedule races), and every tenant-scoped route added to the matrix in `test/tenancy.test.ts`, and every public route tested for what it must not reveal (`test/public-booking.test.ts`). Booking fixtures live in `test/booking-helpers.ts`.
- **Agent evals:** `apps/api/evals/*.eval.ts`, run with `pnpm eval`.
- **E2E (Playwright):** `apps/web/e2e/` covers manual booking, chat booking, reschedule/cancel, and receptionist takeover.

## File Organization

- `apps/web/src/app/[locale]/(public|patient|dashboard)/`: routes only, composing features.
- `apps/web/src/features/<feature>/`: feature components and hooks (`useSlots.ts`).
- `apps/web/src/components/{ui,layout,common}/`: shared UI.
- `apps/api/src/modules/<module>/`: `routes.ts`, `controller.ts`, `service.ts`, `repo.ts`.
- `apps/api/src/{agent,channels,jobs,middleware,config,infra,lib}/`: as described in `architecture-context.md`.
- Inside a module, files are factories: `create<Module>Router(deps)`, `create<Module>Controller(service)`, `create<Module>Service(deps)`. Dependencies are injected, never imported from `infra/`.
- `packages/{db,shared,config}/`: shared packages.
- Name files after the responsibility they contain, not the technology.
