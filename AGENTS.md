# MediAgent AI — Agent Rules

This is a **pnpm + Turborepo monorepo: Next.js (App Router) + Tailwind v4 frontend, Express + TypeScript REST API, PostgreSQL/Prisma, Redis/BullMQ, and a LangGraph.js + Groq scheduling agent**. The Next.js app has no business logic and no database access. It is NOT a Next.js full-stack app with API routes. The AI is an administrative scheduling assistant, NOT a medical advisor.

## Application Building Context

Read the following files in order before implementing anything or making an architectural decision:

1. `context/project-overview.md`: product definition, goals, features, and scope
2. `context/architecture-context.md`: stack, folder structure, boundaries, data model, and invariants
3. `context/ui-context.md`: theme, colours, typography, layout, and component conventions
4. `context/code-standards.md`: implementation rules and conventions
5. `context/ai-workflow-rules.md`: development workflow, scoping rules, safety rules, and delivery approach
6. `context/progress-tracker.md`: current phase, completed work, open questions, and next steps

Phase order and "done when" criteria are in `docs/PLAN.md`.

The original project brief is in `source-material/`. Treat it as a read-only reference.

Update `context/progress-tracker.md` after each meaningful implementation change.

If the implementation changes the architecture, scope, or standards documented in the context files, update the relevant file before continuing.
