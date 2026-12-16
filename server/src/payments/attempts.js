import { query, one, tx } from '../db.js'
import { HttpError } from '../util.js'
import { notify, audit } from '../services.js'

// A payment attempt is one Razorpay order for one invoice. Statuses:
//   created   order made, customer has not paid yet        (open)
//   pending   payment authorized/under way, not captured   (open)
//   paid      captured and the invoice was settled
//   failed    gateway reported failure (a later captured payment on the same order still settles)
//   cancelled the customer closed checkout
//   expired   no payment within 30 minutes (late captures are still honoured if the invoice is unpaid)
//   duplicate captured, but the invoice was already settled: money needs refunding in the Razorpay dashboard
export const OPEN = ['created', 'pending']
export const STALE_MINUTES = 30

export const expireStale = () =>
  query(`UPDATE payment_attempts SET status='expired', updated_at=now()
         WHERE status='created' AND created_at < now() - ($1 || ' minutes')::interval RETURNING id`, [String(STALE_MINUTES)])

export const openAttempt = async (invoiceId) => {
  await expireStale()
  return one(`SELECT * FROM payment_attempts WHERE invoice_id=$1 AND status IN ('created','pending')`, [invoiceId])
}

// Used by routes that would change what is payable (claims, extra charges, void).
export async function assertNoPaymentInProgress(invoiceId) {
  if (await openAttempt(invoiceId)) throw new HttpError(409, 'A payment is in progress for this invoice. Finish or cancel it first.')
}

// Settles the invoice from a VERIFIED captured payment. Safe to call many times and concurrently
// (webhook + browser verify): the invoice status update and the unique payment row guarantee a single settlement.
export async function settleCaptured(attempt, { paymentId, amountPaise, currency }) {
  if (currency !== 'INR' || amountPaise !== attempt.amount * 100) {
    await query(`UPDATE payment_attempts SET status='failed', provider_payment_id=$2, failure_reason='amount_or_currency_mismatch', updated_at=now()
                 WHERE id=$1 AND status <> 'paid'`, [attempt.id, paymentId])
    await audit(null, 'payment_mismatch', 'payment_attempt', attempt.id)
    return { settled: false, reason: 'mismatch' }
  }
  let result
  try {
    result = await tx(async (q) => {
      const done = await q(`SELECT status FROM payment_attempts WHERE id=$1`, [attempt.id])
      if (done[0]?.status === 'paid') return { settled: true, already: true }
      const won = await q(`UPDATE invoices SET status='paid', paid_at=now() WHERE id=$1 AND status='unpaid' RETURNING id`, [attempt.invoice_id])
      if (!won.length) {
        await q(`UPDATE payment_attempts SET status='duplicate', provider_payment_id=$2, completed_at=now(), updated_at=now() WHERE id=$1`, [attempt.id, paymentId])
        return { settled: false, reason: 'invoice_not_unpaid' }
      }
      await q(`INSERT INTO payments (invoice_id, amount, method, txn_id) VALUES ($1,$2,'online',$3)`, [attempt.invoice_id, attempt.amount, paymentId])
      await q(`UPDATE payment_attempts SET status='paid', provider_payment_id=$2, failure_reason=NULL, completed_at=now(), updated_at=now() WHERE id=$1`, [attempt.id, paymentId])
      return { settled: true }
    })
  } catch (e) {
    if (/uniq_invoice_payment|duplicate key/i.test(e.message)) {
      await query(`UPDATE payment_attempts SET status='duplicate', provider_payment_id=$2, completed_at=now(), updated_at=now() WHERE id=$1 AND status <> 'paid'`, [attempt.id, paymentId])
      return { settled: false, reason: 'invoice_not_unpaid' }
    }
    throw e
  }
  if (result.settled && !result.already) {
    const inv = await one('SELECT number, patient_id FROM invoices WHERE id=$1', [attempt.invoice_id])
    await notify(inv.patient_id, 'billing', 'Payment received', `Receipt for ${inv.number}: ₹${attempt.amount} paid online.`, { dedupeKey: `paid-${attempt.invoice_id}`, sms: { template: 'billing', vars: [inv.number, attempt.amount] } })
    await audit(inv.patient_id, 'payment_captured', 'invoice', attempt.invoice_id)
  }
  if (result.reason === 'invoice_not_unpaid') await audit(null, 'payment_needs_refund', 'payment_attempt', attempt.id)
  return result
}

export const markFailed = (attemptId, reason) =>
  query(`UPDATE payment_attempts SET status='failed', failure_reason=$2, updated_at=now() WHERE id=$1 AND status IN ('created','pending','expired')`,
    [attemptId, String(reason ?? 'payment_failed').slice(0, 200)])
export const markPending = (attemptId, paymentId) =>
  query(`UPDATE payment_attempts SET status='pending', provider_payment_id=$2, updated_at=now() WHERE id=$1 AND status='created'`, [attemptId, paymentId])

// Applies what the gateway says about one payment to its attempt. `p` is a Razorpay payment entity that
// came from the server-to-server API or from a signature-verified webhook, never from the browser.
export async function applyPayment(attempt, p) {
  if (p.status === 'captured') return settleCaptured(attempt, { paymentId: p.id, amountPaise: Number(p.amount), currency: p.currency })
  if (p.status === 'authorized') { await markPending(attempt.id, p.id); return { settled: false, reason: 'pending' } }
  if (p.status === 'failed') { await markFailed(attempt.id, p.error_description || p.error_code || 'payment_failed'); return { settled: false, reason: 'failed' } }
  return { settled: false, reason: 'pending' }
}

export const attemptById = (id) => one('SELECT * FROM payment_attempts WHERE id=$1', [id])
