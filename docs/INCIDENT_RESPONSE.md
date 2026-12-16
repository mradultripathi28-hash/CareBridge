# Incident response (template for the clinic and developers)

Fill in names and numbers before go-live. Keep a printed copy.

**Contacts:** Incident lead: ____  Developer on call: ____  Clinic owner/data fiduciary contact: ____  Hosting support: ____

## 1. Detect
Signals: admin **System** tab shows Redis/queue trouble; unusual rows in **Audit log** (many `login_failed`, bulk `record` or `download` actions, `payment_bad_signature`, `webhook_bad_signature`); failed-message spikes in **Messages**; provider alerts (Razorpay, Resend, hosting); a user report.

## 2. Contain (first hour)
- Suspected stolen account: deactivate the user (Admin → Staff) or have them reset their password (this signs out all their sessions).
- Suspected leaked secret: rotate it at the provider, update the environment, redeploy. Rotating `JWT_SECRET` signs everybody out (use it if tokens may be stolen).
- Payment tampering: set `PAYMENT_PROVIDER` back to a safe state or disable the webhook in the Razorpay dashboard; check Online payments for `duplicate`/`failed` entries.
- Server compromise: take the site offline at the host, keep the disks/logs, do not delete evidence.

## 3. Investigate
Use the audit log filters (user, action, date) and request ids (`X-Request-Id` shown in the audit table) to see what was accessed and from which IP. Check hosting and provider logs. Write down times and findings as you go.

## 4. Notify
If personal data may have been accessed, the clinic (as data fiduciary) decides on notifying the Data Protection Board and affected patients. **Check current legal requirements and deadlines with a lawyer.** Patients should be told what happened, what data, and what they should do.

## 5. Recover
Restore from backup if data was damaged (see `docs/DEPLOY.md`), re-enable services, force password resets if needed, monitor closely for a week.

## 6. Review
Within two weeks: timeline, root cause, what to change (code, config, process). Add a test for the bug if it was a code defect.
