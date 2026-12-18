# FARABİ — Cloud-Session AI Routing & Token Efficiency Protocol

All development sessions run in **ephemeral cloud environments**. Every session incurs a cold-start context cost; therefore, every task MUST start with a minimal, explicitly scoped routing plan before generating code.

## 1. Cloud-Session Token Rules
1. **One Session = One Scoped Commit/PR:** Never chain unrelated features in the same cloud session. Close the session after pushing and opening the PR, then start fresh to avoid compounding input-token overhead.
2. **Minimal Context Loading:** Load only `AGENTS.md`, the 1–2 relevant `skills/<domain>/SKILL.md` files, and the explicit target directories. Do not scan the entire repository unless auditing.
3. **Fast Loop in Cloud, Heavy Checks in CI:** Run only `typecheck`, `lint`, and targeted `vitest` suites inside cloud sessions. Offload Android Gradle/Emulator builds, full Playwright E2E, and security scanners to GitHub Actions; feed only failing log excerpts back into a fresh fix session.
4. **Cloud Branch & Auto-PR Workflow:** Every cloud session starts a feature/docs/fix branch from latest `origin/main`, pushes the branch, and automatically opens a PR against `main` via `gh pr create` without merging (print the exact GitHub compare URL if `gh` is unavailable).
5. **Compact Handoff (`<= 15 lines`):** End every session with a short bullet summary (PR URL, changed files, migration status, test status, next exact commit goal) for the next cloud session.

## 2. Model & Effort Selection Matrix

Always pick the lowest tier capable of completing the task cleanly. Escalate effort or model tier only on architectural criticality, security risk, or after 2 failed fix attempts.

| Tier | Task Scope | Primary Model | Effort | Orchestrator | Cross-Model QA |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **T1** | Routine & surgical QA fixes, UI styling, docs, seeds | `Helium` | `Low` / `Medium` | `OFF` | None (CI gate) |
| **T2** | Standard feature, Web UI, Zod schema, unit/E2E tests | `Helium` | `Medium` / `High` | `OFF` | None or `Neon 4 (Low)` *(only if touching auth/tenant logic)* |
| **T3** | Multi-layer vertical slice across `shared` + `api` + `web` | `Neon 4 (Medium)` planner + `Helium (Medium)` impl | `Medium` | `Light` *(if `>= 2` independent packages after shared contract exists, else `OFF`)* | `Sonnet 5.5 (Medium)` *(fallback: `Helium (Extra High)` if Neon wrote it, or `Carbon 4 (Low)` if Helium wrote it)* |
| **T4** | Core concurrency, DB locks (`FOR UPDATE`), Capacitor Native/LAN | `Carbon 4` | `Medium` / `High` | `OFF` *(or `Full` with `Helium (Medium)` sub-agents only if `>= 3` parallel modules)* | `Opus 5.5 (Medium)` *(fallback: `Neon 4 (Medium)` targeted read-only review)* |
| **T5** | Security, KVKK & pre-pilot audit *(read-only)* | *(Review only)* | — | `OFF` | `Opus 5.5 (Medium / High)` *(fallback: `Carbon 4 (Low / Medium)`)* |

### Gemini Helium Effort Guide
- **`Low`:** Single-file mechanical edits, `.md` docs, simple seeds/styles.
- **`Medium` *(default)*:** Surgical QA fixes, standard React views, Zod schemas, unit/E2E tests, orchestrator leaf tasks.
- **`High`:** Complex Web/API slices (e.g., MEB 6-column Excel bridge, printable barcode/spine PDF labels) or multi-file debugging.
- **`Extra High`:** Read-only cross-model QA of Neon/Carbon PRs or root-cause debugging after 2 failed attempts (never for routine coding).

## 3. Orchestrator Gate
- Keep Orchestrator **`OFF`** for sequential tasks or changes touching `<= 4` files (avoids multiplying cloud system-prompt overhead).
- Enable **`Light`** only after shared contracts (`packages/farabi-shared`) exist and `>= 2` independent packages can run in parallel via `Helium (Medium)`.
- Enable **`Full`** only for cross-repo milestones (`>= 3` parallel modules) with `Helium (Medium)` sub-agents.

## 4. Mandatory Cross-Model QA & Zero-Install Fallback Rule
Invoke an independent reviewer on the `git diff` or scoped files only — never resend the full conversation history:
- **`Sonnet 5.5 (Medium)`** *(fallback when Claude quota unavailable: `Helium (Extra High)` for Neon PRs, `Carbon 4 (Low)` for Helium PRs)*: New Playwright/Maestro tests, MEB Excel import/export logic, USB HID / ML Kit barcode parsers, legacy PC web performance checks.
- **`Opus 5.5 (Medium / High)`** *(fallback: `Neon 4 (Medium)` for T4, `Carbon 4 (Low / Medium)` for T5)*: Any change to authentication, JWT/refresh rotation, RBAC `preHandler`, `school_id` query scoping, PostgreSQL transactions/locks, database migrations, or student/KVKK data fields.
- **Zero-Install Targeted Read-Only QA Rule:** For Claude-quota fallback and low-token reviews, read only the scoped security/domain files, never run `pnpm install`, Docker, or test suites already executed by GitHub Actions, and omit `[LOW]` nits.

## 5. Pre-Flight Prompt Header (Paste Before Every Cloud Session)

```text
[PRE-FLIGHT PLAN]
- Task / Commit: <e.g., Commit 2 - Shared barcode parser & Drizzle schema>
- Tier & Model: <T1-T5 | Helium (Low/Med/High/Extra High) | Neon 4 | Carbon 4>
- Orchestrator: <OFF | Light | Full>
- QA Gate: <None | Neon 4 (Low/Med) | Sonnet 5.5 (Med) | Opus 5.5 (Med/High) | fallback>
- Context Scope (Read ONLY): AGENTS.md, skills/<name>/SKILL.md, <target paths>
- Cloud Verification: <e.g., pnpm typecheck && pnpm --filter @farabi/shared test>
- Done Criteria: <exact files + branch from origin/main + push + auto-PR against main (do NOT merge)>
```
