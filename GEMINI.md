# FARABİ — Gemini CLI Instructions

Follow `AGENTS.md` in the repository root as the authoritative project constitution.

## Context Loading Order
1. `AGENTS.md` — Architecture boundaries and hard constraints.
2. `skills/<relevant-skill>/SKILL.md` — Domain-specific rules for the current task.
3. `packages/farabi-shared/` — Shared TypeScript types, Zod schemas, and barcode parsers.

## Engineering Discipline
- Before proposing a new npm dependency, verify whether the existing stack (Fastify, Drizzle, Zod, React, Tailwind, Capacitor) already covers the requirement.
- After modifying any file under `skills/`, run or instruct running `pnpm run skills:sync` and verify with `pnpm run skills:check`.