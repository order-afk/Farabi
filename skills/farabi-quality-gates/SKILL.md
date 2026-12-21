---
name: farabi-quality-gates
description: Operational verification checklist for FARABI covering lint, typecheck, build, Playwright E2E preview fallback, PostgreSQL integration gating, and 64 MB VRAM CSS/SVG grep guards.
---

# FARABİ Quality Gates

Run this checklist before opening a PR or finalizing changes. For test strategy, regression scenarios, and UI architecture rules, see `skills/test-automation/SKILL.md` and `skills/web-interface/SKILL.md`.

## 1. Core Workspace Gates
- Run in order and fix every error before committing:
  - `pnpm run skills:check` (whenever `skills/**` changed, run `pnpm run skills:sync` first)
  - `pnpm lint`
  - `pnpm typecheck` (runs workspace typechecks and `tsc -p tsconfig.e2e.json --noEmit`)
  - `pnpm build`

## 2. Database & Integration Tests
- Check PostgreSQL availability before running `@farabi/api` integration tests:
  - Verify `DATABASE_URL` is exported and reachable (e.g., `pg_isready` or `pnpm db:up`).
  - Apply migrations in sorted order with `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <file>` if needed.
  - Run `pnpm --filter @farabi/shared test` (no DB required).
  - Run `pnpm --filter @farabi/api test` only when PostgreSQL 16 is reachable; otherwise report integration tests as skipped due to missing `DATABASE_URL`.

## 3. Playwright E2E Recipe
- Default run: `pnpm run test:e2e`.
- If Playwright's managed `webServer` times out (slow cold build or port conflict):
  1. Build first with `pnpm build`.
  2. Start API and web preview servers manually in separate shells/background processes.
  3. Wait for `/health` and the web preview port to return HTTP `200`.
  4. Re-run with `PLAYWRIGHT_SKIP_WEBSERVER=1 pnpm run test:e2e`.
  5. Stop background preview servers after the run.

## 4. Low-Spec 64 MB VRAM Guard Grep
- Run against `apps/farabi-web/src` before merging UI/CSS changes:
  ```bash
  rg -n "@keyframes|animate-|backdrop-filter|<filter|feGaussianBlur|will-change" apps/farabi-web/src
  ```
- Ban matches for:
  - `@keyframes` and `animate-` utility animations
  - `backdrop-filter` / glassmorphism blur
  - SVG `<filter>` and `feGaussianBlur`
  - Persistent `will-change` hints
  - Heavy multi-layer `box-shadow` stacks (inspect `shadow-` / `box-shadow` changes manually and keep shadows single-layer or border-only)
- Verify no unpaginated large tables or heavy eager imports were added to the initial bundle.
