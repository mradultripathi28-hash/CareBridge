# CareBridge: production-readiness analysis and roadmap

Baseline taken before any change: **55/55 end-to-end checks pass** (smoke 13, phase2 13, phase3 13, hardening 10, roles 6), the client builds, and
`npm audit --omit=dev` reports 0 high/critical issues. Work continues in this repository; existing routes, tables and tests are kept.

## 1. Current implementation (what exists and is verified)

| Area | State |
|---|---|
| Auth | bcrypt, JWT 8h, role + active re-checked from DB on every request, lockout and rate limits (**in memory**), reset/invite links (hashed single-use tokens) |
| Booking / consultations / records | Complete; DB-enforced slot, invoice and claim uniqueness; finalized records locked |
| Billing | Invoices, items, void, cash/card/UPI by admin, patient online payment through a **mock** provider (`services.js`) |
| Notifications | In-app rows only. `mailer.send` and `channels.email/sms` are log-only stubs |
| Video | Jitsi **public** iframe; random room id shown only to the appointment's two users in a time window. Not access-controlled at Jitsi |
| ABDM | ABHA number/address stored and format-checked. **No integration** |
| Insurance | Manual admin approve/reject, one policy per patient. No providers, documents, timeline or reconciliation |
| Assistant | Deterministic rules, no model, nothing stored |
| Background work | `setInterval` hourly reminder sweep (does not work on serverless) |
| Audit | `audit_log` (user, action, entity, id, time). No IP, request id, chain, retention. Admin viewer exists |
| Deployment | Docker compose, nginx, Vercel Services config, CI (tests, build, audit, stack smoke) |

## 2. Missing functionality (by requested phase)

1. **Payments:** real gateway, order creation, signature and webhook verification, attempt/transaction history, receipt download.
2. **Email/SMS:** providers, templates, delivery status, retries, preferences/consent, de-duplication.
3. **Video:** self-hosted/authenticated Jitsi with JWT, token minting, waiting room, participant/status tracking.
4. **ABDM:** an adapter module, consent artefacts, logs. Needs ABDM sandbox onboarding.
5. **Insurance:** provider registry, adapters, documents, timeline, reconciliation, patient notifications.
6. **AI assistant:** LLM provider, Hindi/English, record-aware answers under authorization, usage monitoring.
7. **Redis/BullMQ:** shared limiter and lockout, job queues, repeatable reminder jobs.
8. **Audit:** request id, IP, hash chain, verification, retention, append-only enforcement.
9. **Security/compliance:** consent model, retention policy, incident response, review notes.
10. **Tests:** each of the above, against stubbed provider endpoints where no credentials exist.

## 3. Files that will change

Server: `services.js` (providers), `routes/billing.js`, `app.js` (raw body for webhooks), `config.js`, `db.js` (migrations), `routes/appointments.js` (video),
`routes/insurance.js`, `routes/assistant.js`, `routes/auth.js` and `admin.js` (notifications, audit), `security.js` (Redis limiter), `index.js` (workers).
New server modules planned: `payments/razorpay.js`, `notify/` (email, sms, queue), `video/jitsi.js`, `abdm/`, `insurance/`, `ai/`, `audit.js`, `queue.js`.
Client: `PatientTabs.jsx` (checkout, history), `VideoRoom.jsx`, `Assistant.jsx`, `InsuranceProfile.jsx`, `AdminPhase3/4.jsx` (providers, claims, audit).
Infrastructure: `docker-compose.yml` (Redis, worker), `.env.example`, `client/security-headers.conf` (CSP for Razorpay), `vercel.json`, CI.

## 4. Database changes (all additive, via the existing idempotent migration)

`payment_attempts`, `payment_webhook_events`; `notification_outbox` (+ per-user `notification_preferences`/consent); `video_sessions`, `video_events`;
`abdm_links`, `abdm_consents`, `abdm_logs`; `insurance_providers`, `claim_events`, `claim_documents`; `ai_usage`; `audit_log` gains `request_id`, `ip`, `prev_hash`, `hash`.
No existing column is dropped or retyped, and no data is deleted.

## 5. External credentials and accounts required

| Service | Needed | Without it |
|---|---|---|
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (test mode is free) | Code and signature logic are tested against a local stub of Razorpay's API; **live checkout is untested** |
| Resend (email) | API key + verified sending domain | Stub-tested only |
| MSG91 (SMS) | auth key, sender id, and **DLT-registered templates** (mandatory in India) | Stub-tested only |
| Jitsi | A self-hosted Jitsi with JWT auth, or 8x8 JaaS (app id, key id, private key) | Token minting is unit-tested; a real meeting is **not** |
| ABDM | Sandbox client id/secret and HIP/HIU registration | Adapter and consent logic tested against a stub; **no claim of working ABDM** |
| Insurers | Per-insurer API access (usually via TPA agreements) | Manual flow stays as the working path |
| Gemini (or other LLM) | API key | Provider interface tested with a stub; assistant falls back to the rule-based one |
| Redis | `REDIS_URL` (Upstash works with serverless) | Falls back to the in-memory limiter, with a clear warning |

## 6. Security risks found (current state)

1. **Mock payments** are the only provider, so production cannot take money. (Phase 1.)
2. **Rate limits, lockout and reminders are per instance**, so on serverless they are effectively bypassable. (Phase 7.)
3. **Public Jitsi**: anyone who learns a room id can join; the app check does not stop that. (Phase 3.)
4. **Tokens are in `localStorage`**, so any XSS can steal them. There is no CSP on Vercel (nginx has one). Mitigations are planned in phase 9; httpOnly cookies need a CSRF design.
5. **Audit log is a plain, editable table** with no chain. (Phase 8.)
6. **Lab files default to the database**; on Vercel there is no disk. Object storage is the real fix.
7. **No consent model** for sharing records with insurers, ABDM or AI. (Phases 4, 6, 9.)
8. `JWT_SECRET` rotation, refresh tokens and a revocation list do not exist (only password-change invalidation).
9. LLM use of medical data needs explicit consent, data minimisation and a provider data-processing agreement. This is a legal step, not only a code one.

## 7. Architecture note: BullMQ and serverless

BullMQ needs a **long-running worker** and a TCP Redis connection. Vercel functions cannot host a persistent worker.
Plan: queues are always filled through Redis; jobs are processed by (a) a worker process (the same image with `node src/worker.js`, run in
compose or on any always-on host), or (b) on Vercel, a **Vercel Cron-triggered `/api/internal/jobs/drain`** route that processes due jobs for a bounded time.
Both use the same job handlers. Reminder scheduling is a repeatable job, not an in-process timer.

## 8. Recommended order

1. **Payments** (revenue-critical, self-contained) <- in progress
2. Redis + BullMQ foundation (rate limit, lockout, queues, drain route)
3. Email and SMS on that queue (preferences, status, retries)
4. Audit hardening (request id, IP, hash chain, retention)
5. Video security (JWT tokens, waiting room, status)
6. Insurance automation (providers, documents, timeline, reconciliation)
7. AI assistant (provider interface, consent, authorization)
8. ABDM module (adapter + consent; blocked on sandbox access)
9. Security/compliance review and documents
10. Final regression, Docker test, audit, deployment guide

Each phase ends with: what changed, files, DB changes, test run, regressions fixed.
