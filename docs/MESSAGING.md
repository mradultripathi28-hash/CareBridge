# E-mail and SMS: Phase 2

**Status:** implemented and tested against local stand-ins for Resend and MSG91 (9 checks). **Not tested against the real services**
(no keys). The Resend request and Svix webhook signature follow Resend's documented format. The MSG91 Flow request shape follows
MSG91's public docs but is the least certain part: verify it with a real DLT template before relying on SMS.

## How it works
`notify()` still writes the in-app notification, then `dispatch()` (`server/src/messaging/outbox.js`) decides per channel and records one
`message_outbox` row: `queued → sending → sent → delivered | bounced | complained`, or `failed`, or `skipped` with a reason.
A `message.send` job (BullMQ, 5 attempts, exponential backoff) sends it. Temporary provider errors (429, 5xx, network) retry; other errors fail at once.
Rows are claimed atomically, so a message is never sent twice, and Resend also receives an idempotency key.

| Rule | Behaviour |
|---|---|
| E-mail | On by default, user can turn it off. Reset/invite e-mail ignores that choice. |
| SMS | **Off until the user opts in** (needs a valid mobile number; consent time stored and audited; revocable). Never used for security mail. |
| De-duplication | `dedupeKey` per message and channel (`reminder-<appointment>`, `paid-<invoice>`). |
| Bounce / complaint | The address is suppressed and no further e-mail is sent. |
| Unconfigured channel | Recorded as `skipped: provider_not_configured`, never as sent. |
| Privacy | The outbox stores no address. Reset links live only in the job data and are never written to the database. SMS carries only DLT template ids and short variables. |

## Configuration (separate per channel)
E-mail: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` (verified domain), `RESEND_WEBHOOK_SECRET`; add a webhook to
`https://YOUR-DOMAIN/api/webhooks/resend` for delivered, bounced and complained.
SMS: `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY`, `SMS_TEMPLATE_REMINDER`, `SMS_TEMPLATE_BILLING` (DLT-approved MSG91 template ids; variables `var1`, `var2` in order:
reminder = doctor, time; billing = invoice number, amount). The server refuses to start if a selected provider is missing its keys.

## Browser push
Every in-app notification is also pushed to the devices where the user switched **Push on this device** on (dashboard account settings).
It needs no third-party account: run `npm run vapid` in `server/`, then set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.
Only the title is sent, so no names or results appear on a lock screen. Endpoints are limited to the Google, Mozilla, Apple and Microsoft push
services, dead subscriptions are deleted, and signing out unsubscribes the device. Pushes are sent once, inline, with no retry.
On iPhone, the site must first be added to the Home Screen; CareBridge has no web app manifest yet, so iPhone push is untested.

## Where it shows
Patients: **Insurance & profile → Notifications**. Admins: **Messages** tab (status, attempts, reason, retry for failed notification messages; no addresses or text) and `GET /api/admin/messages`.
API: `GET/PUT /api/notifications/preferences`, `POST /api/webhooks/resend`, `POST /api/admin/messages/:id/retry`.

## Limits
- **SMS delivery reports are not implemented**: `sent` means MSG91 accepted it, not that the phone received it.
- Without Redis, messages are sent inline in the request and are not retried; use Redis in production (Phase 7).
- Only reminders and payment receipts can also be sent by SMS. Everything else is e-mail only.
- No WhatsApp, no per-category preferences, no e-mail templates in other languages.
- Security e-mails that fail cannot be re-queued by an admin (links are not stored); the user requests a new one.
