# CareBridge — Phases 1–3 + production hardening

Implements the Healthcare & Patient Management proposal. Phase 1: registration/login, doctor profiles, departments, online
booking, doctor and admin dashboards, role-based access. Phase 2: consultations, digital prescriptions, medical records,
lab reports, billing, online payments (test mode), notifications and reporting. Phase 3: video consultations, pharmacy &
inventory, insurance claims, an ABDM assessment, and a navigation assistant.

**Stack:** React 19 + Vite + Tailwind CSS 4 (client), Node + Express 5 (server), PostgreSQL via PGlite (embedded, no install).

## Run

```powershell
cd server; npm install; npm start        # API on http://localhost:4000 (seeds demo data on first run)
cd client; npm install; npm run dev      # app on http://localhost:5173 (proxies /api to the server)
```

Tests: `cd server; npm test` (55 end-to-end API checks on an in-memory database).
Reset demo data: `cd server; npm run seed`.

## Demo accounts (seed data, demo only)

| Role    | Email                    | Password   |
|---------|--------------------------|------------|
| Patient | patient@carebridge.test  | Demo@1234  |
| Doctor  | doctor@carebridge.test   | Demo@1234  |
| Admin   | admin@carebridge.test    | Demo@1234  |
| Lab technician | lab@carebridge.test | Demo@1234 |
| Pharmacist | pharmacy@carebridge.test | Demo@1234 |
| Receptionist | reception@carebridge.test | Demo@1234 |

Other seeded doctors: rohan@, priya@, imran@, neha@ `carebridge.test` (same password).

## What is in Phase 1

- **Patients:** register, sign in, browse doctors/departments, book with live slots, view / reschedule / cancel.
- **Doctor sign-up:** a doctor can apply at `/register/doctor`. The listing stays hidden and unbookable until an admin checks the
  medical registration (by hand, not automatically) and approves it under Admin > Doctors.
- **Doctors:** day view of appointments, confirm → check in → complete, cancel, edit weekly availability.
- **Admin:** stats (patients, doctors, today, revenue, by department, 7-day trend), all appointments with filters,
  walk-in booking, doctor and department management, patient search.
- **Booking rules:** slots generated from doctor schedules; double booking blocked server-side by a partial unique
  index (safe under concurrent requests); no past dates; statuses pending → confirmed → checked-in → completed / cancelled. Only the doctor can confirm.
- **Security:** bcrypt password hashing, JWT sessions (8 h), role checks on every protected route, ownership checks
  on appointments, generic login errors.

## What is in Phase 2

- **Consultations & prescriptions:** the doctor documents symptoms, diagnosis, notes, treatment plan, follow-up and
  medicines. Drafts are private; **Finalize** publishes to the patient, marks the visit completed and creates the invoice
  (a visit can only be completed this way). Finalized records are locked.
- **Medical records:** patients see their own finalized records and can print/save prescriptions. A doctor can view the
  history of patients they have an appointment with. Admins cannot read clinical notes. Record reads/writes are audited
  (`audit_log` table).
- **Lab:** doctors request tests from a consultation; the admin role (acting as lab staff) enters results and may attach a
  PDF/PNG/JPEG (max 1.5 MB, type-checked, served as an attachment with `nosniff`). Patient, requesting doctor and admin can download.
- **Billing:** invoice per completed visit; admin can add charges, void unpaid invoices, or record cash/card/UPI payments.
  Patients pay in full online. Payment is exactly-once (unique index + atomic status claim). Receipts print / save as PDF.
- **Online payments:** run through a provider interface in `server/src/services.js`. Only a **mock test-mode provider** exists
  (no real money moves). To go live, add a provider (e.g. Razorpay) with the same `charge()` contract and set `PAYMENT_PROVIDER`.
- **Notifications:** in-app bell for bookings, confirmations, cancellations, reschedules, records, lab results, invoices and
  payments. Email/SMS/WhatsApp are pluggable adapters (`channels` in `services.js`); they only log when `NOTIFY_LOG=1`.
  Reminders for tomorrow's appointments run hourly (idempotent) and can be triggered from Admin → Reports.
- **Reports:** revenue (paid), outstanding, by day / doctor / department, appointment status counts, lab counts, and an
  invoices CSV export (spreadsheet-formula safe).

## What is in Phase 3

- **Video consultations:** admin marks doctors as video-enabled; patients choose *In person* or *Video call* when booking.
  The appointment's own patient and doctor can join from their dashboards from 15 minutes before to 90 minutes after the
  start time, once confirmed. Video runs on Jitsi (`JITSI_DOMAIN`, default `meet.jit.si`), embedded in the app. The public
  Jitsi server has no per-user auth, so the access control is a 96-bit random room id that is only revealed to the two
  participants (joins are audited). **For production, self-host Jitsi with JWT auth.** I could not exercise camera/microphone in
  the automated browser, so live audio/video is untested; the access rules are covered by tests.
  Times use the server's local clock, so run the server in the clinic's timezone.
- **Pharmacy & inventory** (admin tab): medicines with price, stock and reorder level (low-stock flags), stock receipts and
  write-offs with a movement log (stock can never go below zero), and a dispensing queue of finalized prescriptions.
  Dispensing is all-or-nothing and exactly-once, deducts stock, and creates a separate pharmacy invoice (`PH-…`).
- **Insurance:** patients save a policy and submit a claim on an unpaid invoice; admin approves (full or partial) or
  rejects. The approved amount reduces what the patient pays; payment is blocked while a claim is under review; fully
  covered invoices are settled by admin with method `insurance`. Rejected claims can be resubmitted. Claim amounts are
  manually decided, there is no connection to any insurer.
- **ABHA fields:** saved and format-checked only. See `docs/ABDM_ASSESSMENT.md` for the integration assessment (no ABDM
  integration is built).
- **Navigation assistant** (chat button, all pages): deterministic and rule-based, so no model is involved and no data
  leaves the server. It checks for emergencies first (directs to 112), refuses medical advice/diagnosis/dosing, suggests a
  department for common symptoms without diagnosing, and links to booking, records, labs, billing, insurance and video. Messages
  are not stored; it is rate limited per IP. A hosted LLM could replace it later, keeping the safety rules in front.

Reports note: "revenue" is the billed value of paid invoices, including the insurer-covered portion.

## Production hardening (done)

- **Config guard:** with `NODE_ENV=production` the server refuses to start unless `JWT_SECRET` (32+ chars), `CLIENT_ORIGIN` and
  `DATABASE_URL` are set, and warns-as-error on the mock payment provider (`ALLOW_MOCK_PAYMENTS=1` allows it for staging).
- **Hosted PostgreSQL:** set `DATABASE_URL` (and `DB_SSL=1` for managed databases) to use a `pg` Pool; otherwise the embedded
  PGlite is used. The suites also pass against the `pg` driver over a real Postgres wire connection (PGlite's socket server);
  I have not run them against a managed Postgres service.
- **No demo accounts in production:** demo data is seeded only outside production (or with `SEED_DEMO=1`). On the first
  production start set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ chars) to create the administrator, then remove the password.
- **Auth:** per-IP rate limits on auth routes, 5-failure lockout per account+IP (15 min), password policy (8-72 chars, letter +
  number), **password reset** by emailed single-use 30-minute link (token stored hashed, same reply whether or not the email exists),
  **change password**. Resetting/changing a password signs out all other sessions, and every request re-checks the account and role
  in the database, so deleted users and role changes take effect immediately.
- **HTTP:** security headers, `no-store` caching, request ids (`REQUEST_LOG=1` for one JSON log line per request, no bodies or
  tokens), clean 400/413 on bad bodies, `/health`, graceful shutdown. Set `TRUST_PROXY=1` behind a load balancer so rate limits see real client IPs.
- Reset emails go through `mailer` in `server/src/services.js`; with no provider configured nothing is sent (`NOTIFY_LOG=1` prints them for development).

## Staff roles, file storage and audit log (done)

- **Lab technician and pharmacist roles:** each has its own dashboard (`/lab`, `/pharmacy`) and can use only that area. They have no
  access to billing, insurance, reports, admin pages, appointments or medical records. Admins keep access to both areas as a backstop.
  Admins invite staff under **Admin → Staff**: the invitee gets an emailed link (valid 3 days) to choose their own password, so no
  admin ever knows it. Deactivating an account locks the person out on their next request, and it can be reversed.
- **Lab files outside the database:** `STORAGE_DRIVER=disk` with `STORAGE_DIR` (a mounted, encrypted, backed-up volume) stores each file
  under a random key; the database keeps only the key. Replaced files are deleted. Files stored in the database by earlier versions
  still download, and `npm run move-files` (in `server`) migrates them. The default driver is `db` for development.
  **An S3/GCS driver is not written:** `server/src/storage.js` defines the three-method contract (`put`, `get`, `remove`) for adding one.
- **Audit log viewer (Admin → Audit log):** read-only, filter by action, user and dates, paged. It records sign-ins and failed
  sign-ins, clinical-record access, lab file downloads, password resets/changes, and staff creation/deactivation. It does not store IP
  addresses, and entries have no free-text detail.

## Deployment (written, not run)

`docker-compose.yml` (PostgreSQL + API + nginx), the two Dockerfiles, `.env.example` and `scripts/backup.sh` / `restore.sh` are in
place; see [docs/DEPLOY.md](docs/DEPLOY.md). The production start-up path was verified against PostgreSQL without Docker, but the
**images and compose file have never been built or run locally** (no Docker on the build machine). The CI workflow (`.github/workflows/ci.yml`) builds and smoke-tests them on GitHub; still do a dry run on staging first.

## Still to do before production

- Plug in real providers: payment gateway (with webhook verification), email/SMS (`mailer`, `channels`). Not possible without accounts/keys.
- Rate limiters and lockout are in memory (per server instance); use Redis if you run more than one instance.
- HTTPS termination (not part of the compose stack), a practised restore drill, monitoring/alerts, and the compliance review from the proposal (consent, retention, incident response).
- An S3/GCS storage driver if you do not want a disk volume.
- Audit log retention and tamper-evidence (it is a normal table an admin database user can edit); IP addresses in audit entries.
- Self-host Jitsi with JWT auth; real timezone handling for appointments; decide ABDM scope with the client.
- Move login tokens from localStorage to httpOnly cookies (needs CSRF protection) if your threat model requires it.
