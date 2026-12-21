---
name: farabi-privacy-review
description: Security and KVKK review checklist covering data minimization, public/kiosk donorNote and PII boundaries, RBAC + tenant scoping, log redaction, upload magic-bytes/no-SVG, and SSRF checks.
---

# FARABİ Privacy & Security Review

Run this review checklist on PRs touching auth, API routes, public/kiosk views, logging, imports, or outbound HTTP calls. For auth token lifecycle, Argon2id, RBAC roles, and `frb_card_` generation, see `skills/security-privacy/SKILL.md`.

## 1. KVKK Data Minimization
- Reject any field, column, import column, or payload that accepts, stores, or exposes:
  - Turkish National ID (`T.C. Kimlik No` / `tc_no` / `tckn`)
  - Phone numbers or home addresses
  - Any unapproved personal attribute beyond `school_number`, `first_name`, `last_name`, `grade`, `section`, and active/soft-delete flags
- Require digital student cards to carry only revocable random `frb_card_` tokens — never student names, numbers, or internal PKs.
- Use synthetic test data only in seeds, fixtures, and screenshots.

## 2. Public & Kiosk Boundary
- Audit every unauthenticated, public, catalog, and kiosk endpoint/DTO:
  - Return **zero student/borrower PII** (no names, school numbers, loan histories, or card tokens).
  - Return **zero `donorNote` / `donor_note`** or internal librarian remarks.
  - Project explicit safe columns in queries (`select({ ... })`) instead of returning raw DB rows (`select()`).

## 3. Access Control & Tenant Scoping
- Verify every non-public API route enforces both:
  1. Backend role check via Fastify `preHandler` (never UI-only hiding).
  2. Authenticated `school_id` scoping on every DB query/mutation.
- Confirm `student`/`teacher` callers can only read their own records, and `student_assistant` callers are blocked from admin, settings, import/export, `audit_logs`, and deletion routes.

## 4. Log Redaction
- Check Pino/Fastify logger config and route handlers to ensure zero leakage of:
  - Passwords, password hashes, JWTs, refresh tokens, cookies, API keys, or secrets
  - `card_token` values, student names, or `school_number` values in info/error logs
- Keep production error `details` free of stack traces, SQL strings, and raw request bodies.

## 5. Upload & Outbound Request Safety
- Validate uploaded files by **magic bytes** (not only MIME header or file extension) and enforce size limits.
- **Reject SVG uploads** (`image/svg+xml`, `.svg`, `<svg`) to prevent stored XSS.
- For any server-side URL fetch (covers, ISBN/metadata lookups): allowlist `https://` hosts, block private/loopback/link-local IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`), disable unsafe redirects, and set short timeouts.
