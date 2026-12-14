import { Router } from 'express'
import { createHash } from 'node:crypto'
import { query, one } from '../db.js'
import { HttpError, wrap } from '../util.js'
import { audit } from '../services.js'
import * as rzp from '../payments/razorpay.js'
import { applyPayment } from '../payments/attempts.js'

// Razorpay -> CareBridge. Public URL, so authenticity rests entirely on the HMAC of the exact raw body.
const r = Router()

async function handle(evt) {
  const pay = evt.payload?.payment?.entity
  const orderId = pay?.order_id ?? evt.payload?.order?.entity?.id
  if (!orderId) return { outcome: 'ignored', orderId: null, paymentId: null }
  const attempt = await one('SELECT * FROM payment_attempts WHERE provider_order_id=$1', [orderId])
  if (!attempt) return { outcome: 'unknown_order', orderId, paymentId: pay?.id ?? null }
  if (!pay) return { outcome: 'ignored', orderId, paymentId: null }
  if (['payment.captured', 'order.paid', 'payment.authorized', 'payment.failed'].includes(evt.event)) {
    const out = await applyPayment(attempt, pay)
    return { outcome: out.settled ? 'settled' : (out.reason ?? 'applied'), orderId, paymentId: pay.id }
  }
  return { outcome: 'ignored', orderId, paymentId: pay.id }
}

r.post('/razorpay', wrap(async (req, res) => {
  if (!rzp.isRazorpay()) throw new HttpError(404, 'Not found')
  const raw = req.rawBody
  if (!rzp.verifyWebhookSignature(raw, req.get('x-razorpay-signature'))) {
    await audit(null, 'webhook_bad_signature', 'payment_webhook', null)
    throw new HttpError(401, 'Invalid signature')
  }
  const evt = req.body ?? {}
  const eventId = req.get('x-razorpay-event-id') || createHash('sha256').update(raw).digest('hex')
  const fresh = await query(`INSERT INTO payment_webhook_events (event_id, event_type) VALUES ($1,$2) ON CONFLICT (event_id) DO NOTHING RETURNING id`,
    [eventId, String(evt.event ?? 'unknown').slice(0, 60)])
  if (!fresh.length) return res.json({ ok: true, duplicate: true }) // Razorpay retries; each event is processed once
  try {
    const { outcome, orderId, paymentId } = await handle(evt)
    await query('UPDATE payment_webhook_events SET outcome=$2, order_id=$3, payment_id=$4 WHERE id=$1', [fresh[0].id, outcome, orderId, paymentId])
    res.json({ ok: true, outcome })
  } catch (e) {
    await query('DELETE FROM payment_webhook_events WHERE id=$1', [fresh[0].id]).catch(() => {}) // let Razorpay retry
    throw e
  }
}))

export default r
