// Razorpay integration: orders, signature verification, webhooks, duplicates, concurrency, receipts.
// Razorpay's HTTP API is replaced by a local stub; every signature check uses real HMACs.
import './setup.js'
import './payments.env.js'
import http from 'node:http'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { seed } from '../src/seed.js'
import { query } from '../src/db.js'

const KEY = process.env.RAZORPAY_KEY_ID, SECRET = process.env.RAZORPAY_KEY_SECRET, WH = process.env.RAZORPAY_WEBHOOK_SECRET
const hm = (secret, data) => createHmac('sha256', secret).update(data).digest('hex')

// ---- stub of Razorpay's REST API ----
const orders = new Map(), payments = new Map()
let orderCalls = 0, lastOrderBody = null
const stub = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
    if (req.headers.authorization !== 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64')) return send(401, { error: { code: 'BAD_REQUEST_ERROR' } })
    const url = req.url.replace(/^\/v1/, '')
    if (req.method === 'POST' && url === '/orders') {
      orderCalls++; lastOrderBody = JSON.parse(Buffer.concat(chunks).toString())
      const o = { id: `order_stub${orderCalls}`, ...lastOrderBody, status: 'created' }
      orders.set(o.id, o); return send(200, o)
    }
    let m
    if ((m = url.match(/^\/payments\/([\w-]+)$/))) return payments.has(m[1]) ? send(200, payments.get(m[1])) : send(404, { error: { code: 'BAD_REQUEST_ERROR' } })
    if ((m = url.match(/^\/orders\/([\w-]+)\/payments$/))) return send(200, { items: [...payments.values()].filter((p) => p.order_id === m[1]) })
    send(404, {})
  })
})
await new Promise((ok) => stub.listen(0, '127.0.0.1', ok))
const STUB = `http://127.0.0.1:${stub.address().port}/v1`
process.env.RAZORPAY_API_BASE = STUB

await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
const seen = [] // every response body, to prove secrets never leave the server

async function call(method, path, body, token, headers = {}) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text(); seen.push(text)
  let json = null; try { json = JSON.parse(text) } catch { /* binary */ }
  return { status: res.status, body: json, text, headers: res.headers }
}
async function webhook(evt, { secret = WH, eventId, tamper, noSig } = {}) {
  const raw = JSON.stringify(evt)
  const headers = { 'Content-Type': 'application/json', ...(eventId ? { 'X-Razorpay-Event-Id': eventId } : {}) }
  if (!noSig) headers['X-Razorpay-Signature'] = hm(secret, raw)
  const res = await fetch(base + '/webhooks/razorpay', { method: 'POST', headers, body: tamper ? raw.replace('50000', '5') : raw })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10) }
let passed = 0
const t = (name) => { passed++; console.log('  ok -', name) }

const p1 = await login('patient@carebridge.test')
const p2 = (await call('POST', '/auth/register', { name: 'Other Pat', email: 'other@x.test', password: 'Passw0rd99' })).body.token
const admin = await login('admin@carebridge.test')
const me1 = (await call('GET', '/auth/me', null, p1)).body.user.id
const doctorId = (await call('GET', '/doctors')).body[0].id
const monday = nextMonday()
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
let slot = 0, seq = 0
// A visit with an unpaid invoice of Rs 500, created directly in the database (no real data is involved).
async function invoice(total = 500) {
  const time = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30'][slot++ % 8]
  const date = addDays(monday, 7 * Math.floor((slot - 1) / 8)) // a new week once the day's slots are used
  const a = (await call('POST', '/appointments', { doctorId, date, time }, p1))
  assert.equal(a.status, 201, 'booking for test invoice')
  const number = `INV-T${++seq}`
  const [inv] = await query(`INSERT INTO invoices (number, appointment_id, patient_id) VALUES ($1,$2,$3) RETURNING id`, [number, a.body.id, me1])
  await query(`INSERT INTO invoice_items (invoice_id, description, amount) VALUES ($1,'Consultation',$2)`, [inv.id, total])
  return { id: inv.id, number }
}
const capture = (order, id, { amount = 50000, status = 'captured', currency = 'INR' } = {}) => {
  const p = { id, order_id: order, amount, currency, status }
  payments.set(id, p); return p
}
const evt = (event, p) => ({ event, payload: { payment: { entity: p } } })
const paymentsCount = async (invId) => Number((await query('SELECT count(*)::int AS n FROM payments WHERE invoice_id=$1', [invId]))[0].n)
const invStatus = async (invId) => (await query('SELECT status FROM invoices WHERE id=$1', [invId]))[0].status
const checkoutSig = (o, p) => hm(SECRET, `${o}|${p}`)

try {
  // ---------- config and order creation ----------
  const cfg = await call('GET', '/billing/config', null, p1)
  assert.deepEqual(cfg.body, { provider: 'razorpay', keyId: KEY })
  assert.equal((await call('GET', '/billing/config')).status, 401)
  const A = await invoice()
  assert.equal((await call('POST', `/billing/${A.id}/order`, null, p2)).status, 404)           // someone else's invoice
  assert.equal((await call('POST', `/billing/${A.id}/order`)).status, 401)
  const o1 = await call('POST', `/billing/${A.id}/order`, null, p1)
  assert.equal(o1.status, 200)
  assert.equal(o1.body.amount, 50000); assert.equal(o1.body.currency, 'INR'); assert.equal(o1.body.keyId, KEY)
  assert.equal(lastOrderBody.amount, 50000); assert.equal(lastOrderBody.receipt, A.number)
  const o1b = await call('POST', `/billing/${A.id}/order`, null, p1)
  assert.equal(o1b.body.orderId, o1.body.orderId); assert.equal(orderCalls, 1)               // double click -> same order
  const idem = await call('POST', `/billing/${A.id}/order`, null, p1, { 'Idempotency-Key': 'key-abcdef-123' })
  assert.equal(idem.body.orderId, o1.body.orderId)
  assert.equal((await call('POST', `/billing/${A.id}/order`, null, p1, { 'Idempotency-Key': 'bad key!' })).status, 400)
  t('orders: amount in paise from the server, ownership enforced, repeat clicks reuse one order')

  // ---------- an open payment freezes what is payable ----------
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: A.id }, p1)).status, 409)
  assert.equal((await call('POST', `/billing/${A.id}/items`, { description: 'x', amount: 10 }, admin)).status, 409)
  assert.equal((await call('POST', `/billing/${A.id}/void`, null, admin)).status, 409)
  assert.equal((await call('POST', `/billing/${A.id}/pay`, { method: 'cash' }, admin)).status, 409)
  assert.equal((await call('POST', `/billing/${A.id}/pay`, null, p1)).status, 409)            // mock-style pay is closed in razorpay mode
  t('while a payment is in progress: no claim, no new charge, no void, no cash, no mock pay')

  // ---------- browser verification ----------
  const oid = o1.body.orderId
  assert.equal((await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: 'f'.repeat(64) }, p1)).status, 400)
  assert.equal((await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1' }, p1)).status, 400)
  assert.equal((await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: checkoutSig(oid, 'pay_A1') }, p2)).status, 404)
  // correct signature, but the gateway has no such payment: the browser's word alone is not enough
  assert.equal((await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: checkoutSig(oid, 'pay_A1') }, p1)).status, 404)
  assert.equal(await invStatus(A.id), 'unpaid')
  capture(oid, 'pay_A1', { status: 'authorized' })
  const pend = await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: checkoutSig(oid, 'pay_A1') }, p1)
  assert.equal(pend.body.status, 'pending'); assert.equal(pend.body.invoice.status, 'unpaid')
  capture(oid, 'pay_A1')
  const ok = await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: checkoutSig(oid, 'pay_A1') }, p1)
  assert.equal(ok.body.status, 'paid'); assert.equal(ok.body.invoice.status, 'paid')
  assert.equal(ok.body.invoice.payment.method, 'online'); assert.equal(ok.body.invoice.payment.txn_id, 'pay_A1')
  const replay = await call('POST', `/billing/${A.id}/verify`, { razorpay_order_id: oid, razorpay_payment_id: 'pay_A1', razorpay_signature: checkoutSig(oid, 'pay_A1') }, p1)
  assert.equal(replay.status, 200); assert.equal(await paymentsCount(A.id), 1)
  assert.equal((await call('POST', `/billing/${A.id}/order`, null, p1)).status, 409)          // already paid
  t('verify: bad/missing signature rejected, gateway re-checked, paid only when captured, replay safe')

  // ---------- amount / order mismatch ----------
  const B = await invoice()
  const ob = (await call('POST', `/billing/${B.id}/order`, null, p1)).body.orderId
  capture(ob, 'pay_B1', { amount: 40000 })
  const mm = await call('POST', `/billing/${B.id}/verify`, { razorpay_order_id: ob, razorpay_payment_id: 'pay_B1', razorpay_signature: checkoutSig(ob, 'pay_B1') }, p1)
  assert.equal(mm.body.status, 'failed'); assert.equal(await invStatus(B.id), 'unpaid')
  const C = await invoice()
  const oc = (await call('POST', `/billing/${C.id}/order`, null, p1)).body.orderId
  capture('order_somebody_else', 'pay_C1')
  const wrongOrder = await call('POST', `/billing/${C.id}/verify`, { razorpay_order_id: oc, razorpay_payment_id: 'pay_C1', razorpay_signature: checkoutSig(oc, 'pay_C1') }, p1)
  assert.equal(wrongOrder.status, 400); assert.equal(await invStatus(C.id), 'unpaid')
  t('a captured payment with the wrong amount or belonging to another order never settles an invoice')

  // ---------- webhooks ----------
  const D = await invoice()
  const od = (await call('POST', `/billing/${D.id}/order`, null, p1)).body.orderId
  const pd = capture(od, 'pay_D1')
  assert.equal((await webhook(evt('payment.captured', pd), { noSig: true })).status, 401)
  assert.equal((await webhook(evt('payment.captured', pd), { secret: 'wrong' })).status, 401)
  assert.equal((await webhook(evt('payment.captured', pd), { secret: SECRET })).status, 401)    // checkout secret is not the webhook secret
  assert.equal((await webhook(evt('payment.captured', pd), { tamper: true })).status, 401)     // body changed after signing
  assert.equal(await invStatus(D.id), 'unpaid')
  const w1 = await webhook(evt('payment.captured', pd), { eventId: 'evt_D1' })
  assert.equal(w1.status, 200); assert.equal(w1.body.outcome, 'settled')
  assert.equal(await invStatus(D.id), 'paid')
  const w2 = await webhook(evt('payment.captured', pd), { eventId: 'evt_D1' })
  assert.equal(w2.body.duplicate, true); assert.equal(await paymentsCount(D.id), 1)
  assert.equal((await webhook(evt('payment.captured', capture('order_unknown', 'pay_U1')), { eventId: 'evt_U1' })).body.outcome, 'unknown_order')
  assert.equal((await query(`SELECT count(*)::int AS n FROM payment_webhook_events WHERE event_id IN ('evt_D1','evt_U1')`))[0].n, 2)
  t('webhooks: signature over the raw body is mandatory; valid events settle without the browser; replays are ignored')

  const E = await invoice()
  const oe = (await call('POST', `/billing/${E.id}/order`, null, p1)).body.orderId
  const pe = capture(oe, 'pay_E1', { status: 'failed' }); pe.error_description = 'Card declined'
  assert.equal((await webhook(evt('payment.failed', pe), { eventId: 'evt_E1' })).body.outcome, 'failed')
  let hist = (await call('GET', '/billing/transactions', null, p1)).body.find((x) => x.provider_order_id === oe)
  assert.equal(hist.status, 'failed'); assert.equal(hist.failure_reason, 'Card declined')
  assert.equal(await invStatus(E.id), 'unpaid')
  capture(oe, 'pay_E2')                                                                         // customer retried on the same order
  assert.equal((await webhook(evt('payment.captured', payments.get('pay_E2')), { eventId: 'evt_E2' })).body.outcome, 'settled')
  assert.equal(await invStatus(E.id), 'paid')
  const F = await invoice()
  const of = (await call('POST', `/billing/${F.id}/order`, null, p1)).body.orderId
  assert.equal((await webhook(evt('payment.captured', capture(of, 'pay_F1', { amount: 100 })), { eventId: 'evt_F1' })).body.outcome, 'mismatch')
  assert.equal(await invStatus(F.id), 'unpaid')
  t('webhooks: failed payments recorded, a later capture on the same order still settles, amount mismatches never settle')

  // ---------- duplicate payment for an already-paid invoice ----------
  const G = await invoice()
  const og1 = (await call('POST', `/billing/${G.id}/order`, null, p1)).body.orderId
  await query(`UPDATE payment_attempts SET status='expired' WHERE provider_order_id=$1`, [og1])
  const og2 = (await call('POST', `/billing/${G.id}/order`, null, p1)).body.orderId
  assert.notEqual(og1, og2)
  capture(og2, 'pay_G2')
  assert.equal((await call('POST', `/billing/${G.id}/verify`, { razorpay_order_id: og2, razorpay_payment_id: 'pay_G2', razorpay_signature: checkoutSig(og2, 'pay_G2') }, p1)).body.status, 'paid')
  const late = await webhook(evt('payment.captured', capture(og1, 'pay_G1')), { eventId: 'evt_G1' })     // the abandoned first order is paid later
  assert.equal(late.body.outcome, 'invoice_not_unpaid')
  assert.equal(await paymentsCount(G.id), 1)
  const dup = (await call('GET', '/billing/transactions?status=duplicate', null, admin)).body
  assert.ok(dup.some((x) => x.provider_payment_id === 'pay_G1'), 'admin can see the payment that needs a refund')
  assert.equal((await call('GET', '/billing/transactions?status=duplicate', null, p1)).body.some((x) => x.status === 'duplicate' && x.provider_payment_id !== 'pay_G1'), false)
  t('a second payment for an already-paid invoice is recorded as a duplicate for refund, never as a second settlement')

  // ---------- concurrency ----------
  const H = await invoice()
  const oh = (await call('POST', `/billing/${H.id}/order`, null, p1)).body.orderId
  const ph = capture(oh, 'pay_H1')
  const vbody = { razorpay_order_id: oh, razorpay_payment_id: 'pay_H1', razorpay_signature: checkoutSig(oh, 'pay_H1') }
  const results = await Promise.all([
    call('POST', `/billing/${H.id}/verify`, vbody, p1), call('POST', `/billing/${H.id}/verify`, vbody, p1),
    webhook(evt('payment.captured', ph), { eventId: 'evt_H1' }), webhook(evt('payment.captured', ph), { eventId: 'evt_H2' }),
    call('GET', `/billing/${H.id}/payment-status`, null, p1),
  ])
  assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.status)))
  assert.equal(await paymentsCount(H.id), 1); assert.equal(await invStatus(H.id), 'paid')
  t('browser verify and webhooks racing each other settle the invoice exactly once')

  // ---------- cancel / status / pending ----------
  const I = await invoice()
  const oi1 = (await call('POST', `/billing/${I.id}/order`, null, p1)).body.orderId
  const cn = await call('POST', `/billing/${I.id}/cancel`, null, p1)
  assert.equal(cn.body.status, 'cancelled'); assert.equal(cn.body.invoice.status, 'unpaid')
  const oi2 = (await call('POST', `/billing/${I.id}/order`, null, p1)).body.orderId
  assert.notEqual(oi1, oi2)
  capture(oi2, 'pay_I2')                                                                        // paid, but the browser closed before telling us
  const st = await call('GET', `/billing/${I.id}/payment-status`, null, p1)
  assert.equal(st.body.status, 'paid'); assert.equal(st.body.invoiceStatus, 'paid')
  const J = await invoice()
  const oj = (await call('POST', `/billing/${J.id}/order`, null, p1)).body.orderId
  capture(oj, 'pay_J1')
  assert.equal((await call('POST', `/billing/${J.id}/cancel`, null, p1)).body.status, 'paid')    // cancel cannot undo a captured payment
  assert.equal((await call('GET', `/billing/${J.id}/payment-status`, null, p2)).status, 404)
  t('cancel reopens payment, never discards captured money, and status polling reconciles with the gateway')

  // ---------- receipts and history ----------
  const rc = await fetch(`${base}/billing/${A.id}/receipt.pdf`, { headers: { Authorization: `Bearer ${p1}` } })
  const buf = Buffer.from(await rc.arrayBuffer())
  assert.equal(rc.status, 200); assert.equal(rc.headers.get('content-type'), 'application/pdf')
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-'); assert.ok(rc.headers.get('content-disposition').includes(`Receipt-${A.number}.pdf`))
  assert.equal((await fetch(`${base}/billing/${A.id}/receipt.pdf`, { headers: { Authorization: `Bearer ${p2}` } })).status, 404)
  assert.equal((await fetch(`${base}/billing/${A.id}/receipt.pdf`)).status, 401)
  assert.equal((await fetch(`${base}/billing/${A.id}/receipt.pdf`, { headers: { Authorization: `Bearer ${admin}` } })).status, 200)
  const K = await invoice()
  assert.equal((await fetch(`${base}/billing/${K.id}/receipt.pdf`, { headers: { Authorization: `Bearer ${p1}` } })).status, 409)
  const mine = (await call('GET', '/billing/transactions', null, p1)).body
  assert.ok(mine.length >= 8 && mine.every((x) => x.patient_name === 'Demo Patient'))
  assert.equal((await call('GET', '/billing/transactions', null, p2)).body.length, 0)
  const all = (await call('GET', '/billing/transactions', null, admin)).body
  assert.ok(all.length >= mine.length)
  const stats = new Set(all.map((x) => x.status))
  for (const s of ['paid', 'failed', 'cancelled', 'duplicate', 'created']) assert.ok(stats.has(s), `history has ${s}`)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='download' AND entity='receipt'`)).length > 0)
  t('receipts download as PDF for the owner and admin only, and payment history is complete and private')

  // ---------- gateway failures and secrets ----------
  const L = await invoice()
  process.env.RAZORPAY_API_BASE = 'http://127.0.0.1:1/v1'
  const down = await call('POST', `/billing/${L.id}/order`, null, p1)
  process.env.RAZORPAY_API_BASE = STUB
  assert.equal(down.status, 502); assert.ok(!/127\.0\.0\.1|razorpay/i.test(down.text))
  assert.equal((await query('SELECT count(*)::int AS n FROM payment_attempts WHERE invoice_id=$1', [L.id]))[0].n, 0)
  assert.equal((await call('POST', `/billing/${L.id}/order`, null, p1)).status, 200)             // recovers once the gateway is back
  for (const text of seen) { assert.ok(!text.includes(SECRET) && !text.includes(WH), 'secret leaked in a response') }
  t('gateway outage gives a clean error and no half-created state; no secret ever appears in a response')

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('FAILED:', e)
  process.exitCode = 1
} finally {
  server.close(); stub.close()
  process.exit(process.exitCode ?? 0)
}
