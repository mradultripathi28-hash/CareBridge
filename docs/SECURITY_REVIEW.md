# Security review (self-assessment)

This is the developers' own review of the code in this repository. It is **not** an independent audit or penetration test and is **not** a
statement of legal compliance (DPDP Act 2023, IT Act, ABDM/NHA rules, Telemedicine Practice Guidelines). Get that from qualified people before handling real patients.

| Area | What exists | Gaps / risks |
|---|---|---|
| Authentication | bcrypt hashes; JWT 8 h; role, active flag and password-change time re-checked in the database on every request; deactivated users and old tokens stop working at once | No MFA, no refresh/revocation list, no password breach check. Token is stored in `localStorage`, so an XSS bug would expose it |
| Brute force | 5 failed sign-ins lock an account+IP for 15 min; per-route rate limits; shared through Redis when `REDIS_URL` is set | Per-instance only without Redis |
| Password reset | 32-byte random token, only its SHA-256 stored, 30 min, single use, same reply for unknown e-mails, other sessions signed out | Link is e-mailed; mailbox security is out of scope |
| Authorization | Role checks on every route; ownership checks for patient data, invoices, lab files, receipts; tests for cross-user access | Route-by-route permission test (`permissions.test.js`) covers every route for anonymous and all five roles; relationship rules (e.g. doctor-patient) are covered by separate tests |
| SQL injection | Parameterized queries throughout; dynamic fragments use fixed column lists or numeric ids | None known |
| XSS | React escapes output; e-mail HTML escapes user text; API sends `default-src 'none'` CSP | The Vercel deployment sends no CSP for the web app (nginx does) |
| CSRF | Bearer token in a header, not a cookie, so classic CSRF does not apply | Moving to cookies later needs CSRF tokens |
| CORS | Locked to `CLIENT_ORIGIN` in production | |
| Uploads/downloads | Lab files size-limited, served only to owner/doctor/lab/admin through authenticated calls, `nosniff`; stored outside the DB with the disk driver | No malware scan; disk driver is not available on Vercel |
| Payments | Server-side amounts, signature + gateway re-check, signed webhook, replay-safe, no card data touches the app | Live Razorpay never exercised |
| Messaging | Consent for SMS, opt-out for e-mail, bounce suppression, no address/link stored in the outbox | Provider calls tested only against stubs |
| Audit | Logins, record access, downloads, account changes; request id and IP (configurable); admin-only viewer | Hash-chained: edits and deletions in the middle are detected (admin integrity check). Still **editable by anyone with database access** who recomputes the chain; newest-entry removal needs an external copy of the head hash (`AUDIT_CHAIN.md`) |
| Secrets | Only environment variables; server refuses unsafe production config; `.env` files ignored by git | No secret rotation procedure for `JWT_SECRET` (rotating signs everyone out) |
| Dependencies | `npm audit --omit=dev` in CI (high/critical fail the build) | No automated update PRs |
| Transport/headers | HSTS in production, `X-Frame-Options`, `nosniff`, `no-referrer`, no-store | TLS is the host's job |
| Video | Random room id shown only to the appointment's two users in a time window | Public Jitsi: anyone with the id can join; no JWT |
| Backups | `scripts/backup.sh` / `restore.sh` for Postgres (compose) | Never run in a real restore drill; no encryption of backup files; on Supabase, backups depend on the plan and have not been restore-tested |

## Top risks to fix before real patients
1. Make the video room authenticated (self-hosted Jitsi with JWT).
2. Restrict database access (roles that cannot UPDATE/DELETE `audit_log`) and keep an external copy of the audit head hash. The hash chain itself is done.
3. Send a CSP on the Vercel deployment and consider httpOnly cookies with CSRF protection.
4. Independent security test and a legal review of consent, retention and telemedicine rules.
5. Run a real backup restore drill.
