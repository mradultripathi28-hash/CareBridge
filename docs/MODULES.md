# Core modules: what is delivered

| # | Module | Status | Where |
|---|---|---|---|
| 1 | **Patient management** | Done | Registration (self or front desk), demographics (date of birth, gender, blood group, address, emergency contact), allergies and conditions, ABHA number (format-checked only), consent, data export, account requests, admin search / block / reactivate, admin patient summary |
| 2 | **Doctor management** | Done | Admin adds/edits doctors, departments, fees, active flag; doctor maintains own profile (speciality, bio, experience), weekly availability, time off, own patient list, follow-ups |
| 3 | **Online appointments & scheduling** | Done | Slots from availability minus time off, double-booking prevented in the database, book / cancel / reschedule, walk-in booking by admin, status flow (pending to completed), calendar export, reminders, video-visit link |
| 4 | **Electronic medical records** | Done | Consultation (symptoms, diagnosis, notes, plan, follow-up), **vitals with BMI**, prescription, lab requests and results with correction history, finalize-to-publish, patient history for the treating doctor (audited), allergy cross-check at prescribing and at the pharmacy |
| 5 | **Hospital administration dashboard** | Done | Needs-attention overview, appointments, billing, payments, insurance claims, pharmacy, lab, reports, doctors, departments, patients, requests, staff, audit log with integrity check, messages, system status, account |

Also built beyond the five: billing and Razorpay payments (untested with live keys), insurance claims, pharmacy and lab dashboards, two-step sign-in.

## Added in this pass
Patient demographics/health profile, vitals, allergy cross-check, front-desk patient registration, administrative patient summary, doctor self-profile.

## Limits to tell the client
- The allergy check is a **text match** against what the patient typed (e.g. "penicillin" matches "Penicillin V"). It will not catch drug-class relationships (a penicillin allergy and amoxicillin). It is a reminder, not clinical decision support.
- Vitals are recorded per consultation; there is no trend chart.
- No structured diagnosis codes (ICD-10), no scanned-document upload to the chart other than lab files and claim documents, no vaccination or growth records.
- Administrators see contact, demographics, visits and money for a patient, not diagnoses or notes.
- Everything remains unsuitable for real patient data until the items in `PRODUCTION_READINESS_ASSESSMENT.md` are closed.
