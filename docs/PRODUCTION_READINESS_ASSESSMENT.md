# CareBridge: production-readiness assessment

Written by the developers from the repository state at the commit that adds this file. It is a self-assessment, **not** an independent audit, penetration test or legal opinion.

## Verdict
| Use | Ready? |
|---|---|
| Demo, training, internal pilot with **synthetic** data | **Yes** |
| A real clinic with **real patient data** | **No, not yet.** See "Blockers" below |

## What is verified
- **103 automated end-to-end checks** across 14 suites pass locally (smoke 13, phase 2 13, phase 3 13, hardening 10, roles 6, payments 11, queue 4, Redis-down 3, messaging 9, audit 4, insurance 6, privacy 4, permission matrix 1 (hundreds of role/route calls), audit chain 6). A further real-Redis suite runs only in CI. CI (tests, client build, `npm audit`, Docker stack smoke test) was green on every push through the previous commit.
- `npm audit --omit=dev`: 0 vulnerabilities at the last run.
- Browser-checked by the developer: admin insurance screens, dashboard deep links, keyboard tab navigation, assistant dialog focus. 

## What was built (by the 10 requested phases)
| Phase | State | Real-world status |
|---|---|---|
| 1 Razorpay payments | Built: server-side amounts, signature + gateway re-check, signed webhook, duplicate-payment flagging, receipts | **Never run against Razorpay** (no keys). Needs a test-mode run |
| 2 E-mail / SMS | Built: outbox, retries, preferences, SMS opt-in, bounce suppression, Resend + MSG91 adapters | **Never run against Resend or MSG91.** MSG91 request format unverified; no SMS delivery reports |
| 3 Secure video | **Not built.** Public Jitsi remains; it is not access-controlled | Needs self-hosted Jitsi or 8x8 with JWT |
| 4 ABDM | **Not built.** Assessment only (`ABDM_ASSESSMENT.md`); ABHA stays a stored, unverified field | Needs sandbox onboarding |
| 5 Insurance | Built: insurer registry, claim timeline, documents, partial approval, settlement, reconciliation. Manual review only | No insurer integration exists or is simulated |
| 6 Assistant | Rule-based navigation with deep links; emergency and no-advice rules first | No LLM, by decision |
| 7 Redis / BullMQ | Built, with in-process fallback when Redis is down | Verified in CI against Redis 7, not on your hosting |
| 8 Audit | Request id, IP (configurable), retention, hash chain, admin integrity check | Detection only, not immutability |
| 9 Security / compliance | Self-review, incident plan, data-protection notes, consent history, data export, draft privacy notice | **No legal review**; insurer-sharing consent is recorded but not enforced |
| 10 Testing | 103 checks + CI | No load test, no penetration test, no automated accessibility audit |

## Blockers before real patients
1. **Legal and clinical review** of the privacy notice, consent, retention periods and telemedicine rules (DPDP Act, ABDM, state/medical-council rules). Nothing here is a compliance claim.
2. **Video is not secure.** Do not offer video consultations with real patients on public Jitsi.
3. **Run the providers for real** in their test modes: Razorpay (order, pay, webhook, refund path), Resend (send, bounce, webhook signature), MSG91 (template and Flow request). Fix whatever the real responses show.
4. **Independent security test** (penetration test) and a review of the items in `SECURITY_REVIEW.md`: no MFA, token in `localStorage`, no CSP on the Vercel web app, no malware scan on uploads.
5. **Database hardening:** a database role for the app that cannot change `audit_log`; encrypted, tested backups and a real **restore drill**; confirm Neon region and retention meet your obligations.
6. **Operations:** error monitoring and alerting, a named owner for incidents (`INCIDENT_RESPONSE.md`), secrets set only in the host's settings, `JWT_SECRET` and `CRON_SECRET` generated, demo accounts removed.

## Strongly recommended
- Enforce insurer-sharing consent when a claim is submitted; add account closure/erasure and correction request handling.
- MFA for admin and doctor accounts; move the token to an httpOnly cookie with CSRF protection.
- Focus traps in pop-up forms, a colour-contrast check and a screen-reader pass.
- A load test at the expected number of users; the audit lock serializes writes.
- Copy the audit head hash outside the database on a schedule.

## Known limitations (no change to the above)
- Worker/queue needs a running worker service (Docker compose provides one) or the cron-called `/api/internal/drain` on serverless.
- Disk file storage is unavailable on Vercel; files stay in the database there.
- Only the `manual` insurance adapter exists. Insurer responses are never fabricated.
- ABHA numbers are stored but not verified with ABDM.

## Environment variables
Listed in `.env.example` and the phase documents: `PAYMENTS.md` (Razorpay), `QUEUES.md` (Redis, `CRON_SECRET`, worker), `MESSAGING.md` (Resend, MSG91), `DATA_PROTECTION.md` (`AUDIT_IP`, `AUDIT_RETENTION_DAYS`, `EXPORT_RATE_MAX`), `DEPLOY.md` (core settings).

## Where to read more
Architecture and phases: `PRODUCTION_READINESS_ANALYSIS.md`. Security: `SECURITY_REVIEW.md`, `INCIDENT_RESPONSE.md`. Features: `PAYMENTS.md`, `MESSAGING.md`, `QUEUES.md`, `INSURANCE.md`, `AUDIT_CHAIN.md`, `ACCESSIBILITY_AND_ASSISTANT.md`, `ABDM_ASSESSMENT.md`.
