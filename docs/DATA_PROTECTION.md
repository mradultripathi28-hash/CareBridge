# Data protection notes (engineering view, not legal advice)

## What personal data the app holds
Account (name, e-mail, phone, password hash), health data (appointments, diagnoses, notes, prescriptions, lab results and files, ABHA number/address as entered), financial (invoices, payment references; **no card data**), insurance policy and claims, audit entries (user, action, request id, IP), notification and message history.

## Consent and choices in the product
- SMS: opt-in with recorded time, revocable (Insurance & profile → Notifications).
- E-mail: on by default, can be turned off; account-security mail cannot be turned off.
- Not yet built: a general consent record for processing health data, for sharing with insurers or ABDM, or for AI features; a patient data export; an account deletion/erasure request flow. These need a legal decision first on what must be asked and kept.

## Minimization
Messages carry short text only (SMS: DLT template variables). The outbox stores no address. Reset links are not stored. IP storage can be truncated or disabled (`AUDIT_IP=truncate|off`).

## Retention
- Audit log: kept indefinitely unless `AUDIT_RETENTION_DAYS` (min 90) is set; a daily job purges older rows and records the purge.
- Clinical records, invoices: no automatic deletion. Indian rules for medical record retention differ by record type and state: **decide with legal advice**, then implement.
- Message outbox, payment attempts and webhook event tables: kept (no purge yet).

## Encryption
In transit: TLS at the host/proxy (the app sets HSTS in production). At rest: relies on the database host (Supabase/Postgres disk encryption) and the file volume; the application does **not** add field-level encryption. Backups made with `scripts/backup.sh` are not encrypted by the script.

## Processors the deployment may involve
Hosting (Vercel/VM), database (Supabase or self-hosted Postgres), Razorpay, Resend, MSG91, Redis host. Each needs a data processing agreement and a check on where data is stored. Health data going to e-mail/SMS providers is minimized but still personal data.

## Before real patients
Privacy notice and consent wording, retention schedule, breach procedure (see `INCIDENT_RESPONSE.md`), processor agreements, and an independent review. Use test data only in development and CI; the demo accounts are for development.

## Patient self-service (consent and data export)
- `GET/POST /api/privacy/consents`: the privacy-notice agreement (required; recorded at registration with its version) and optional insurer sharing. Every change is a new row in `consents`, so the history is kept; withdrawals are audited. The privacy notice cannot be withdrawn through the app.
- `GET /api/privacy/export`: patient-only JSON download of the patient's own profile, appointments, consultations and prescriptions, lab tests, invoices and payments, insurance and claim history, notifications, message log and consents. It excludes password hashes and other people's data, lists files by name only, is rate-limited (`EXPORT_RATE_MAX`, default 5 per hour) and audited.
- The privacy notice page (`/privacy`) is a **draft**. The operating clinic must have it reviewed before real use. Insurer-sharing consent is enforced on claim submission and document upload (see `INSURANCE.md`).
- Not built: account deletion or erasure, correction requests, consent for doctors' access. These are handled by contacting the clinic.

## Permission regression test
`server/test/permissions.test.js` reads every route file, requires each route to declare `auth(...)` or be on an explicit public list, then calls each protected route as anonymous and as each of the five roles. It checks 401/403 and fails on any 500 from empty input. A new route without auth makes the test fail.
