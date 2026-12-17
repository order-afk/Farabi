# FARABİ — Claude Code Instructions

Read `@AGENTS.md` in the repository root first and treat all non-negotiable guardrails as strict invariants.

## Working with Skills
- `skills/` is the single source of truth for project skills. `.claude/skills/` is generated automatically by `pnpm run skills:sync`.
- Never edit files inside `.claude/skills/` directly. Update `skills/<skill-name>/SKILL.md` and run `pnpm run skills:sync`.

## Verification Checklist
- Run `typecheck`, `lint`, and `test` for affected workspaces before finalizing changes.
- For any database schema update, generate a Drizzle SQL migration and verify `school_id` isolation and foreign key constraints.