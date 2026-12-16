import { Router } from 'express'
import { createHash } from 'node:crypto'
import { query, one } from '../db.js'
import { HttpError, wrap } from '../util.js'
import { audit } from '../services.js'
import * as rzp from '../payments/razorpay.js'
import { applyPayment } from '../payments/attempts.js'
import { applyDelivery } from '../messaging/outbox.js'
import { createHmac, timingSafeEqual } from 'node:crypto'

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

// Resend -> CareBridge delivery events, signed with Svix (id.timestamp.body, HMAC-SHA256 with the base64 part of the whsec_ secret).
function verifySvix(raw, h, secret, now = Date.now()) {
  if (!secret || !Buffer.isBuffer(raw)) return false
  const id = h['svix-id'], ts = h['svix-timestamp'], sigs = String(h['svix-signature'] ?? '')
  if (!id || !/^\d+$/.test(String(ts)) || Math.abs(now / 1000 - Number(ts)) > 300) return false // reject replays older than 5 minutes
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${ts}.${raw.toString('utf8')}`).digest()
  return sigs.split(' ').some((s) => {
    const [v, sig] = s.split(',')
    const got = Buffer.from(sig ?? '', 'base64')
    return v === 'v1' && got.length === expected.length && timingSafeEqual(got, expected)
  })
}

r.post('/resend', wrap(async (req, res) => {
  if (!process.env.RESEND_WEBHOOK_SECRET) throw new HttpError(404, 'Not found')
  if (!verifySvix(req.rawBody, req.headers, process.env.RESEND_WEBHOOK_SECRET)) {
    await audit(null, 'webhook_bad_signature', 'email_webhook', null)
    throw new HttpError(401, 'Invalid signature')
  }
  const fresh = await query(`INSERT INTO payment_webhook_events (event_id, event_type) VALUES ($1,$2) ON CONFLICT (event_id) DO NOTHING RETURNING id`,
    [`svix-${req.headers['svix-id']}`, String(req.body?.type ?? 'unknown').slice(0, 60)])
  if (!fresh.length) return res.json({ ok: true, duplicate: true })
  const type = String(req.body?.type ?? '').replace(/^email\./, '')
  const out = await applyDelivery(String(req.body?.data?.email_id ?? ''), ['delivered', 'bounced', 'complained'].includes(type) ? type : 'other')
  await query('UPDATE payment_webhook_events SET outcome=$2 WHERE id=$1', [fresh[0].id, out.outcome])
  res.json({ ok: true, outcome: out.outcome })
}))

export default r
