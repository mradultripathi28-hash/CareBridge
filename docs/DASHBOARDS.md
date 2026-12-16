# Dashboards: completion log

## Patient (`/patient`): done
- **Overview** (new default tab): next appointment (with Join video when due), amount to pay and unpaid invoices, lab results waiting / new in the last 14 days, claims under review, completed visits, latest updates. Each tile opens its tab. `GET /api/patient/overview`.
- **Appointments:** *Add to calendar* (`.ics`, `GET /api/appointments/:id/calendar.ics`, patient or doctor of that visit; clinic time = `CLINIC_UTC_OFFSET_MIN`, default 330, visits assumed 30 min) and *Book again* for completed visits.
- **Requests to the clinic** (Insurance & profile): ask for information to be corrected or the account closed. One open request per kind. Admins resolve them through `GET /api/admin/requests` and `POST /api/admin/requests/:id/resolve` (screen comes with the admin dashboard). A closure **deactivates sign-in at once and keeps medical and billing records**; declining needs a reason.
- Already present: records, lab reports, billing and online payment, payment history, insurance policy and claims, contact and ABHA, password, notifications, privacy and data download.
- Not included: prescription refill requests, visit feedback/ratings, family member profiles.
