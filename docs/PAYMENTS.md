# Online payments (Razorpay): Phase 1

**Status:** implemented and tested against a local stand-in for Razorpay's API. **Not yet tested against Razorpay itself**,
because no test keys were available. Before relying on it, run the checklist at the bottom with `rzp_test_` keys.

## Flow
1. Patient clicks Pay. The server (`POST /api/billing/:id/order`) computes the amount owed (total minus approved insurance), creates a Razorpay order, stores a `payment_attempts` row. The amount never comes from the browser. Repeat clicks and an `Idempotency-Key` header return the same order.
2. Razorpay Checkout opens in the browser. On success the browser sends the three identifiers to `POST /api/billing/:id/verify`.
3. The server checks the HMAC signature, then **fetches the payment from Razorpay** and checks order id, amount and currency. Only then is the invoice marked paid and the `payments` row written, in one transaction.
4. `POST /api/webhooks/razorpay` does the same from Razorpay's side (works if the browser closes). The signature is an HMAC of the exact raw body with the webhook secret. Each event id is processed once.
5. Browser and webhook can race; the conditional `UPDATE ... WHERE status='unpaid'` plus the unique `payments(invoice_id)` index ensure one settlement.

## Statuses (`payment_attempts.status`)
`created` → `pending` (authorized) → `paid`; `failed` (a later capture on the same order still settles); `cancelled`; `expired` (30 min without payment); `duplicate` = captured for an invoice already paid, shown to admins as **needs refund** (refunds are done in the Razorpay dashboard; the app does not issue refunds).

While an attempt is open, the invoice cannot be voided, get new charges, be claimed on, or be paid in cash, so the amount cannot change under the customer.

## Endpoints
| Method and path | Who | Purpose |
|---|---|---|
| GET `/api/billing/config` | patient, admin | provider and public key id |
| POST `/api/billing/:id/order` | patient (owner) | create or reuse order |
| POST `/api/billing/:id/verify` | patient (owner) | verify and settle |
| POST `/api/billing/:id/cancel` | patient (owner) | close checkout; settles instead if money was captured |
| GET `/api/billing/:id/payment-status` | patient (owner) | reconcile a pending payment with Razorpay |
| GET `/api/billing/transactions` | patient (own), admin (all, `?status=`) | history |
| GET `/api/billing/:id/receipt.pdf` | owner, admin | receipt, paid invoices only |
| POST `/api/webhooks/razorpay` | Razorpay | signed events |

## Configuration
`PAYMENT_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. The server refuses to start if any is missing. Secrets exist only in the server environment. In the Razorpay dashboard add a webhook to `https://YOUR-DOMAIN/api/webhooks/razorpay` for `payment.captured` and `payment.failed`, with its own secret. With `PAYMENT_PROVIDER=mock` (development) nothing changes.

## Database
Additive migration: `payment_attempts`, `payment_webhook_events`, with unique indexes for one open attempt per invoice and per-patient idempotency keys. No existing table changed.

## Known limits
- No refund API, partial payments, or saved cards. The `duplicate` status exists so admins can see what to refund.
- The page's Content-Security-Policy is set by nginx (updated for Razorpay). Vercel serves no CSP yet (phase 9).
- Abandoned `created` attempts are expired lazily on the next payment action, not by a scheduled job (phase 7).

## Checklist before going live
1. Put `rzp_test_` keys and a webhook secret in the environment; pay a test invoice with Razorpay's test card.
2. Confirm the invoice turns paid and the receipt downloads. Pay once more through the webhook only (close the tab right after paying).
3. Send a failed payment (Razorpay test failure card) and confirm it shows as failed and can be retried.
4. Check the webhook delivery log in the dashboard shows 200s.
5. Only then switch to live keys.
