# FARABİ — Cloud-Session AI Routing & Token Efficiency Protocol

All development sessions run in **ephemeral cloud environments**. Every session incurs a cold-start context cost; therefore, every task MUST start with a minimal, explicitly scoped routing plan before generating code.

## 1. Cloud-Session Token Rules
1. **One Session = One Scoped Commit/PR:** Never chain unrelated features in the same cloud session. Close the session after committing and start fresh to avoid compounding input-token overhead.
2. **Minimal Context Loading:** Load only `AGENTS.md`, the 1–2 relevant `skills/<domain>/SKILL.md` files, and the explicit target directories. Do not scan the entire repository unless auditing.
3. **Fast Loop in Cloud, Heavy Checks in CI:** Run only `typecheck`, `lint`, and targeted `vitest` suites inside cloud sessions. Offload Android Gradle/Emulator builds, full Playwright E2E, and security scanners to GitHub Actions; feed only failing log excerpts back into a fresh fix session.
4. **Compact Handoff (`<= 15 lines`):** End every session with a short bullet summary (changed files, migration status, test status, next exact commit goal) for the next cloud session.

## 2. Model & Effort Selection Matrix

Always pick the lowest tier capable of completing the task cleanly. Escalate effort or model tier only on architectural criticality, security risk, or after 2 failed fix attempts.

| Tier | Task Scope | Primary Model | Effort | Orchestrator | Cross-Model QA |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T1** | Boilerplate, UI styling, docs, seeds, single-file fixes | `Hydrogen 4` | `Low` / `Medium` | `OFF` | None (CI gate) |
| **T2** | Single-package API route, React view, Zod schema, unit/E2E test | `Neon 4` | `Low` / `Medium` | `OFF` | Optional `Sonnet 5.5 (Low)` |
| **T3** | Vertical slice across `shared` + `api` + `web` (e.g., circulation, MEB Excel) | `Neon 4` | `Medium` | `Light` (leaf tasks → `Hydrogen 4 Low`) | `Sonnet 5.5 (Medium)` |
| **T4** | DB schema/indexes, `FOR UPDATE` locking, Capacitor LAN/offline, deep debugging | `Carbon 4` | `Medium` / `High` | `OFF` or `Full` (only if `>= 3` parallel modules) | `Opus 5.5 (Medium)` |
| **T5** | Auth, RBAC, `school_id` tenant isolation, KVKK, pre-pilot audit (diff-only) | *(Review only)* | — | `OFF` | `Opus 5.5 (Medium / High)` |

## 3. Orchestrator Gate
- Keep Orchestrator **`OFF`** for sequential tasks or changes touching `<= 4` files (avoids multiplying cloud system-prompt overhead).
- Enable **`Light`** only after shared contracts (`packages/farabi-shared`) exist and independent leaf work can run in parallel via `Hydrogen 4 (Low)`.
- Enable **`Full`** only for cross-repo milestones (e.g., scaffolding all CI workflows or multi-platform E2E).

## 4. Mandatory Cross-Model QA Triggers
Invoke an independent reviewer (`Sonnet 5.5` or `Opus 5.5`) on the `git diff` only — never resend the full conversation history:
- **`Sonnet 5.5 (Medium)`:** New Playwright/Maestro tests, MEB Excel import/export logic, USB HID / ML Kit barcode parsers, legacy PC web performance checks.
- **`Opus 5.5 (Medium / High)`:** Any change to authentication, JWT/refresh rotation, RBAC `preHandler`, `school_id` query scoping, PostgreSQL transactions/locks, database migrations, or student/KVKK data fields.

## 5. Pre-Flight Prompt Header (Paste Before Every Cloud Session)

```text
[PRE-FLIGHT PLAN]
- Task / Commit: <e.g., Commit 2 - Shared barcode parser & Drizzle schema>
- Tier & Model: <T1-T5 + Low/Medium/High Model>
- Orchestrator: <OFF | Light | Full>
- QA Gate: <None | Sonnet 5.5 (Low/Med) | Opus 5.5 (Med/High) on git diff>
- Context Scope (Read ONLY): AGENTS.md, skills/<name>/SKILL.md, <target paths>
- Cloud Verification: <e.g., pnpm typecheck && pnpm --filter @farabi/shared test>
- Done Criteria: <exact files + commit message; no push>
```
