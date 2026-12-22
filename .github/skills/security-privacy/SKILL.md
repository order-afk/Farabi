---
name: security-privacy
description: KVKK data minimization (zero T.C. Kimlik No), Argon2id password hashing, 15m JWT + rotating 7d refresh tokens, Fastify RBAC preHandler, revocable card tokens, and synthetic test data rules.
---

# Auth, RBAC, KVKK & Security

This skill defines non-negotiable security and privacy controls for **FARABİ**.

## 1. KVKK & Data Minimization
- **Zero `T.C. Kimlik No`:** Never request, accept, store, index, or log Turkish National ID numbers anywhere in the database, API payloads, Excel imports, or logs.
- **Minimal Student Fields:** Store only `school_number`, `first_name`, `last_name`, `grade`, `section`, and `is_active` / `deleted_at`.
- **Synthetic Data Only:** All database seeds, test fixtures, screenshots, and CI examples must use clearly synthetic student names and IDs until formal school approval. Never commit real student or staff records.
- **Teacher Accounts:** Store only the full name and username. Refuse an eleven-digit number in either. Usernames are unique across schools, so a conflict says only that the name is taken. Names, usernames and temporary passwords never go to logs or `audit_logs`.

## 2. Authentication & Session Lifecycle
- **Password Hashing:** Hash all user passwords with **Argon2id** (`argon2` or `@node-rs/argon2`). Never use MD5, SHA, or plain bcrypt without strong cost parameters.
- **Tokens:**
  - **Access Token:** Short-lived JWT (`15m` TTL) containing `user_id`, `school_id`, and `role`.
  - **Refresh Token:** `7d` TTL, stored as a cryptographic hash in PostgreSQL, and **rotated on every refresh** (invalidate used token; revoke token family on reuse detection, except that the immediately previous token gets the same successor again for 15 seconds).
  - **Web Transport:** Deliver refresh tokens via `HttpOnly; SameSite=Lax; Path=/api/v1/auth` cookies (set `Secure` when served over HTTPS).
  - **Mobile Transport:** Return refresh token securely to Capacitor client for native secure storage.
- **Temporary Passwords:** Staff-issued passwords set `users.must_change_password`; `requireAuth` then allows only `auth/me` and `auth/change-password`.
- **Rate Limiting:** Apply strict rate limiting on `/api/v1/auth/login` and `/api/v1/auth/refresh` (via `@fastify/rate-limit`) to mitigate brute-force attempts.

## 3. Backend-Enforced RBAC & Tenant Isolation
- Enforce role checks on the backend using Fastify `preHandler` hooks (never rely on frontend UI hiding).
- **Student Data Isolation:** A `student` or `teacher` may only read their own loans, reservations, and digital card. They must never access other students' borrowing histories.
- **Restricted `student_assistant`:** Duty students (*Nöbetçi Öğrenci*) may only execute checkout, return, and inventory scan endpoints. Block access to user management, `schools.settings_json`, Excel import/export, `audit_logs`, and copy deletion.

## 4. Revocable Digital Student Cards (`card_token`)
- Generate `card_token` using `crypto.randomBytes(24).toString('base64url')` prefixed with `frb_card_`.
- Store a revocable status (`is_active` / `revoked_at`) so lost or compromised cards can be immediately invalidated and reissued without changing `school_number` or student history.
