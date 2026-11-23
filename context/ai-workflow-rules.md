# Development Workflow

## Approach

Build incrementally against these specs. Do not infer or invent behaviour. `docs/PLAN.md` decides phase order and each phase's "done when" criteria. `source-material/project-brief.md` decides features, users, and constraints. When they disagree, the brief wins on scope and the plan wins on engineering approach. Ask before choosing anything else.

**Build order is a rule:** the booking engine (Phase 3) and the booking UI without AI (Phase 4) come before the AI agent (Phase 6). Don't start agent work until the engine's concurrency test passes.

## Scoping Rules

- Work on one subsystem at a time (e.g. "Prisma schema + exclusion constraint", "availability service", "holdSlot tool", "receptionist inbox").
- Prefer small, verifiable increments. Stop after each unit and let the developer review it before starting the next.
- Don't combine unrelated areas in one step.

## When To Split Work

Split a step if it combines:

- A schema migration and the UI that uses it
- A new external provider (Groq, SMTP provider, WhatsApp, Vapi) and business logic
- More than one API module, or more than one agent tool with its prompt changes
- New shared primitives and the screen that uses them, when either is large
- Behaviour that the context files don't clearly define

If a change can't be verified quickly with `pnpm test` and a browser check, it's too broad. Split it.

## Handling Missing Requirements

- Don't invent product behaviour, booking policies, or clinical wording.
- Don't invent facts (hospital names, addresses, phone numbers, emergency numbers, prices, legal text). Use bracketed placeholders such as `[Pilot clinic name]`.
- If a requirement is ambiguous, resolve it in the relevant context file first. If it's missing, add it to Open Questions in `progress-tracker.md`.

## Safety Rules (AI agent)

- Agent prompts and tools must never produce diagnosis, prescription, or treatment advice. Department routing uses only hospital-written department descriptions and keywords.
- Emergency guidance text is official wording. Use the placeholder until the pilot clinic confirms it.
- Any change to prompts, tools, or guardrails requires `pnpm eval` to pass, plus a new eval case for the change.

## Content Rules

- `rw` and `fr` translations, notification templates, and prompts are drafts until a native speaker reviews them. Track this in `progress-tracker.md`.
- WhatsApp template text must match the templates Meta approved, word for word.
- Seed and demo data only may use the brief's sample names.

## Protected Files

Don't modify these unless a task explicitly requires it:

- `source-material/*` (read-only brief)
- `packages/db/prisma/migrations/*` already applied (add new migrations instead)
- `apps/web/src/styles/globals.css` `@theme` (change only together with `ui-context.md`)
- `docs/PLAN.md` (change only with a dated note in the tracker)
- `pnpm-lock.yaml`, `turbo.json`, `packages/config/tsconfig.base.json`, `next.config.ts`, `docker-compose.yml`
- `.env*` files (never read secrets into code or commit them)
- `node_modules/` and the internals of generated shadcn primitives (wrap them rather than editing, unless the primitive itself needs the change)

## Verification

Before calling a unit done (the scripts are created in Phase 0):

1. `pnpm typecheck` and `pnpm build` pass.
2. `pnpm lint` passes with no warnings.
3. `pnpm test` passes. Booking work also runs the concurrency test, and tenant-scoped work the cross-tenant test.
4. Agent work: `pnpm eval` passes.
5. UI work: checked at about 375 px and about 1280 px, in `en`, `rw`, and `fr`, with no missing keys. Main flows are covered by `pnpm test:e2e`.
6. Schema work: `pnpm db:migrate` applies cleanly on a fresh database, and `pnpm db:seed` works.

Record how each unit was verified in `progress-tracker.md`, plus anything not yet verified and why.

## Keeping Docs In Sync

- Folders, routes, data model, or boundaries changed → update `architecture-context.md`
- Tokens, components, or patterns changed → update `ui-context.md`
- Conventions changed → update `code-standards.md`
- Feature scope changed → update `project-overview.md` (and `docs/PLAN.md` if phases move)

The tracker describes the code as it actually is.

## Before Moving To The Next Unit

1. The unit works end to end within its scope.
2. No invariant in `architecture-context.md` was broken.
3. `progress-tracker.md` reflects the completed work.
