# Dashboards: completion log

## Patient (`/patient`): done
- **Overview** (new default tab): next appointment (with Join video when due), amount to pay and unpaid invoices, lab results waiting / new in the last 14 days, claims under review, completed visits, latest updates. Each tile opens its tab. `GET /api/patient/overview`.
- **Appointments:** *Add to calendar* (`.ics`, `GET /api/appointments/:id/calendar.ics`, patient or doctor of that visit; clinic time = `CLINIC_UTC_OFFSET_MIN`, default 330, visits assumed 30 min) and *Book again* for completed visits.
- **Requests to the clinic** (Insurance & profile): ask for information to be corrected or the account closed. One open request per kind. Admins resolve them through `GET /api/admin/requests` and `POST /api/admin/requests/:id/resolve` (screen comes with the admin dashboard). A closure **deactivates sign-in at once and keeps medical and billing records**; declining needs a reason.
- Already present: records, lab reports, billing and online payment, payment history, insurance policy and claims, contact and ABHA, password, notifications, privacy and data download.
- Not included: prescription refill requests, visit feedback/ratings, family member profiles.

## Doctor (`/doctor`): done
- **Appointments:** Day or next-7-days view (`GET /api/doctor/appointments?from=&to=`, max 31 days).
- **My patients:** the doctor's own patients with visit counts, last and next visit, name search, and history (existing audited record access). No e-mail addresses are returned.
- **Follow-ups:** finalized visits whose follow-up date has not been booked since; overdue ones are marked.
- **Availability & time off:** weekly hours as before, plus time-off periods. No slots are offered on those dates (applies to booking and rescheduling). On adding time off the doctor sees the booked visits in the period, or can choose to cancel them and notify the patients. Table `doctor_time_off`.
- **Account:** notification settings and change password (doctors previously had no way to change their password while signed in).
- Not included: e-prescription templates, a stand-alone patient messaging channel, recurring or partial-day time off.

## Lab (`/lab`): done
- **Summary:** waiting, overdue (waiting over 24 h), completed today and in 7 days, oldest waiting age (`GET /api/lab/summary`). The same work list is also used in the admin dashboard's Lab tab.
- **Work list:** waiting requests oldest first with an age badge and an *Overdue* flag; search by patient or test name.
- **Publish once:** a result that is already published can no longer be silently overwritten through the publish route (it answers 409). **Behaviour change:** previously a second publish replaced the result and deleted the old file.
- **Correct result:** needs a reason (5-300 chars) and a real change; the earlier text **and file** are kept in `lab_result_history`, patient and doctor are notified, the change is audited, and patients/doctors see a "Corrected on" note. Lab/admin can open the history and download earlier files (audited). Text-only corrections keep the current file.
- **Account:** notification settings and change password.
- Not included: a test catalog with reference ranges and prices, structured numeric results with abnormal flags, sample collection/barcode tracking, rejecting a request (e.g. sample unsuitable), printing a worklist.

## Pharmacist (`/pharmacy`): done
- **Summary:** prescriptions waiting, low stock (and how many are out), dispensed today with its value, sales over 7 days (`GET /api/pharmacy/summary`).
- **Dispense queue:** oldest first with an age badge, search by patient, doctor or medicine. The dispense form now **pre-fills inventory items matching the prescribed medicines** (name match; the pharmacist confirms or changes), warns **"Not on this prescription"** when a different medicine is chosen, and warns when the quantity exceeds stock.
- **Not filling:** a prescription can be taken off the list with a recorded, audited reason (`prescription_dismissals`); nothing is deleted. Already-dispensed prescriptions cannot be dismissed.
- **Dispensed:** history with items, totals, invoice status, who dispensed, searchable by patient or invoice number.
- **Inventory:** search and a low-stock filter, in addition to the existing add/edit/stock adjustment/movement history.
- **Account:** notification settings and change password.
- Not included: batch numbers and **expiry dates** (stock is a single count per medicine), supplier and purchase orders, returns, drug-interaction or allergy checks, substitution rules. These matter for a real pharmacy and are the next gaps.

## Admin (`/admin`): done
- **Needs attention** (Overview): one list of what is waiting, each item opens its tab: patient requests, appointments awaiting confirmation, insurance claims awaiting a decision, lab requests waiting (and overdue), prescriptions to dispense, medicines at reorder level, unpaid invoices and the amount due from patients (`GET /api/admin/attention`). Tabs show the waiting count, e.g. *Requests (2)*.
- **Requests** (new tab): the screen for patient correction and account-closure requests. Closing deactivates sign-in at once and keeps records; declining needs a note to the patient.
- **Patients:** visits, last visit and unpaid balance per patient, an Active / Blocked filter, and **Block sign-in / Reactivate** for patient accounts (previously only staff accounts could be deactivated). Blocking is audited and never touches records. `PATCH /api/admin/patients/:id`.
- **Account:** notification settings and change password (admins previously had no password change while signed in).
- Already present: appointments and walk-in booking, billing, online payments, insurance claims/insurers/reconciliation, pharmacy, lab, reports, doctors, departments, staff, audit log with integrity check, messages, system status.
- Not included: marking a duplicate Razorpay payment as "refunded" (flagged payments stay flagged, the refund itself is done in the Razorpay dashboard), a clinic settings screen (hours, name, fees policy), bulk actions, role-specific admin permissions (every admin can do everything).

## Two-step sign-in (all roles)
Added to every dashboard's Account tab, plus `/security`. See `MFA.md`.

## Layout

All five dashboards share one shell (`client/src/Shell.jsx`): a sidebar of sections (a drawer on small screens), a top bar with section search, notifications and sign-out, and the open section kept in the address as `?tab=`.

The admin overview reads `GET /admin/dashboard?month=YYYY-MM&period=week|month`: weekly cards with the change against the week before (omitted when there was nothing to compare with), 12 months of appointment outcomes, per-day calendar counts and the most-booked doctors. All figures come from stored rows.

## Reception (`/reception`, role `receptionist`)
Created by an administrator under **Staff**. Administrators can also use the reception API.
- **Queue:** today's appointments; only the doctor can confirm one (staff bookings and rescheduled visits wait as pending); check in (gives a token number per doctor per day), send in, cancel. Refreshes every 30 seconds. Doctors see the token on their schedule.
- **Walk-in booking, patient registration, phone number updates.**
- **Payments:** unpaid totals, recorded as cash, card or UPI. Fully insured invoices are settled by an administrator.
- **Not shown to the desk:** records, health profile, visit reasons, invoice line items, staff, reports and audit log.
- Not built: a public waiting-room display and printed token slips.
