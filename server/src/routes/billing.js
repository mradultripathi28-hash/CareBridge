import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { notify, audit, paymentProvider } from '../services.js'
import { rateLimit } from '../security.js'
import * as rzp from '../payments/razorpay.js'
import { openAttempt, assertNoPaymentInProgress, applyPayment, attemptById } from '../payments/attempts.js'
import { receiptPdf } from '../payments/receipt.js'

const r = Router()
const payLimit = rateLimit({ name: 'pay', windowMs: 60 * 1000, max: Number(process.env.PAY_RATE_MAX ?? 30), key: (req) => `u${req.user?.id ?? req.ip}`, message: 'Too many payment requests. Please wait a moment.' })

const INV_SELECT = `
  SELECT i.id, i.number, i.kind, i.status, i.appointment_id, i.patient_id, pu.name AS patient_name,
         coalesce((SELECT approved_amount FROM insurance_claims WHERE invoice_id=i.id AND status='approved'),0)::int AS insurance_approved,
         (SELECT status FROM insurance_claims WHERE invoice_id=i.id ORDER BY id DESC LIMIT 1) AS claim_status,
         to_char(i.created_at,'YYYY-MM-DD') AS date, to_char(i.paid_at,'YYYY-MM-DD') AS paid_date,
         du.name AS doctor_name, to_char(a.date,'YYYY-MM-DD') AS visit_date,
         coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)::int AS total
  FROM invoices i
  JOIN users pu ON pu.id = i.patient_id
  JOIN appointments a ON a.id = i.appointment_id
  JOIN doctors d ON d.id = a.doctor_id JOIN users du ON du.id = d.user_id`

async function withDetails(invoices) {
  if (!invoices.length) return []
  const ids = invoices.map((i) => Number(i.id)).join(',')
  const items = await query(`SELECT invoice_id, id, description, amount FROM invoice_items WHERE invoice_id IN (${ids}) ORDER BY id`)
  const pays = await query(`SELECT invoice_id, amount, method, txn_id, to_char(created_at,'YYYY-MM-DD') AS date FROM payments WHERE invoice_id IN (${ids})`)
  return invoices.map((i) => ({ ...i, payable: Math.max(i.total - i.insurance_approved, 0), items: items.filter((x) => x.invoice_id === i.id), payment: pays.find((p) => p.invoice_id === i.id) ?? null }))
}

r.get('/mine', auth('patient'), wrap(async (req, res) => {
  res.json(await withDetails(await query(`${INV_SELECT} WHERE i.patient_id=$1 ORDER BY i.id DESC`, [req.user.id])))
}))

r.get('/', auth('admin'), wrap(async (req, res) => {
  const s = req.query.status
  res.json(await withDetails(s
    ? await query(`${INV_SELECT} WHERE i.status=$1 ORDER BY i.id DESC LIMIT 200`, [String(s)])
    : await query(`${INV_SELECT} ORDER BY i.id DESC LIMIT 200`)))
}))

// Admin adds extra charges (e.g. lab tests, procedures) while the invoice is unpaid.
r.post('/:id/items', auth('admin'), wrap(async (req, res) => {
  const { description, amount } = req.body ?? {}
  const amt = Number(amount)
  if (!String(description ?? '').trim() || String(description).length > 200) throw new HttpError(400, 'Description is required')
  if (!Number.isInteger(amt) || amt < 0 || amt > 10_000_000) throw new HttpError(400, 'Amount must be a whole number of rupees')
  const inv = await one('SELECT id,status FROM invoices WHERE id=$1', [Number(req.params.id)])
  if (!inv) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is ${inv.status}`)
  await assertNoPaymentInProgress(inv.id)
  // Adding a charge after a claim was filed would make the claimed/approved amounts stale.
  if (await one(`SELECT 1 AS x FROM insurance_claims WHERE invoice_id=$1 AND status IN ('submitted','approved')`, [inv.id]))
    throw new HttpError(409, 'This invoice has an active insurance claim and can no longer be changed')
  await query('INSERT INTO invoice_items (invoice_id,description,amount) VALUES ($1,$2,$3)', [inv.id, String(description).trim(), amt])
  res.json((await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [inv.id])))[0])
}))

r.post('/:id/void', auth('admin'), wrap(async (req, res) => {
  await assertNoPaymentInProgress(Number(req.params.id))
  const done = await query(`UPDATE invoices SET status='void' WHERE id=$1 AND status='unpaid' RETURNING id`, [Number(req.params.id)])
  if (!done.length) throw new HttpError(409, 'Only unpaid invoices can be voided')
  res.json({ ok: true })
}))

// Pay in full. Patients pay online through the provider; admin/reception records offline payments.
r.post('/:id/pay', auth('patient', 'admin', 'receptionist'), wrap(async (req, res) => {
  const inv = (await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [Number(req.params.id)])))[0]
  if (!inv || (req.user.role === 'patient' && inv.patient_id !== req.user.id)) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is already ${inv.status}`)
  if (inv.total <= 0) throw new HttpError(409, 'Nothing to pay on this invoice')
  if (inv.claim_status === 'submitted') throw new HttpError(409, 'An insurance claim is under review for this invoice; payment opens once it is decided')

  // Patient pays what insurance does not cover. A fully covered invoice is settled by the clinic.
  let method, txnId
  if (req.user.role === 'patient') {
    if (rzp.isRazorpay()) throw new HttpError(409, 'Use the online checkout to pay this invoice')
    if (inv.payable === 0) throw new HttpError(409, 'This invoice is fully covered by insurance; the clinic will settle it')
    const charge = await paymentProvider().charge({ amount: inv.payable, reference: inv.number })
    if (!charge.ok) throw new HttpError(402, 'Payment was declined')
    method = 'online'; txnId = charge.txnId
  } else {
    if (req.user.role === 'receptionist' && inv.payable === 0) throw new HttpError(403, 'An administrator settles fully insured invoices')
    await assertNoPaymentInProgress(inv.id)
    method = String(req.body?.method ?? '')
    if (inv.payable === 0 ? method !== 'insurance' : !['cash', 'card', 'upi'].includes(method))
      throw new HttpError(400, inv.payable === 0 ? 'Fully insured invoices are settled with method "insurance"' : 'method must be cash, card or upi')
    txnId = `${method.toUpperCase()}-${inv.number}`
  }
  try {
    await tx(async (q) => {
      const won = await q(`UPDATE invoices SET status='paid', paid_at=now() WHERE id=$1 AND status='unpaid' RETURNING id`, [inv.id])
      if (!won.length) throw new HttpError(409, 'Invoice is already paid')
      await q('INSERT INTO payments (invoice_id,amount,method,txn_id) VALUES ($1,$2,$3,$4)', [inv.id, inv.payable, method, txnId])
    })
  } catch (e) {
    if (/uniq_invoice_payment|duplicate key/i.test(e.message)) throw new HttpError(409, 'Invoice is already paid')
    throw e
  }
  await notify(inv.patient_id, 'billing', 'Payment received', `Receipt for ${inv.number}: ₹${inv.payable} paid (${method}).`, { dedupeKey: `paid-${inv.id}`, sms: { template: 'billing', vars: [inv.number, inv.payable] } })
  if (req.user.role !== 'patient') await audit(req.user.id, 'payment_recorded', 'invoice', inv.id)
  const paid = (await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [inv.id])))[0]
  // Line items can name medicines and tests, so the desk gets the totals only.
  res.json(req.user.role === 'receptionist' ? { id: paid.id, number: paid.number, status: paid.status, payable: paid.payable } : paid)
}))

// ======================= Online payments (Razorpay) =======================
// The browser is never trusted: an invoice is marked paid only after the server has verified the signature
// AND fetched the payment from Razorpay (or received a signature-verified webhook) and checked order, amount and currency.
const loadInvoice = async (id) => (await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [id])))[0]
const ownInvoice = async (req) => {
  const inv = await loadInvoice(Number(req.params.id))
  if (!inv || inv.patient_id !== req.user.id) throw new HttpError(404, 'Invoice not found')
  return inv
}
const requireRazorpay = () => { if (!rzp.isRazorpay()) throw new HttpError(409, 'Online checkout is not enabled') }
const ID = /^[A-Za-z0-9_-]{5,64}$/

r.get('/config', auth('patient', 'admin'), wrap(async (_req, res) => {
  res.json({ provider: rzp.mode(), keyId: rzp.isRazorpay() ? rzp.keyId() : null })
}))

// Creates (or returns the existing) order for the amount the patient still owes.
r.post('/:id/order', auth('patient'), payLimit, wrap(async (req, res) => {
  requireRazorpay()
  const inv = await ownInvoice(req)
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is already ${inv.status}`)
  if (inv.total <= 0) throw new HttpError(409, 'Nothing to pay on this invoice')
  if (inv.claim_status === 'submitted') throw new HttpError(409, 'An insurance claim is under review for this invoice; payment opens once it is decided')
  if (inv.payable === 0) throw new HttpError(409, 'This invoice is fully covered by insurance; the clinic will settle it')
  const key = req.get('idempotency-key') ?? null
  if (key !== null && !ID.test(key)) throw new HttpError(400, 'Invalid Idempotency-Key')

  const reply = (a) => res.json({ attemptId: a.id, orderId: a.provider_order_id, amount: a.amount * 100, currency: a.currency, keyId: rzp.keyId(), invoice: inv.number, status: a.status })
  if (key) {
    const same = await one('SELECT * FROM payment_attempts WHERE patient_id=$1 AND idempotency_key=$2', [req.user.id, key])
    if (same) { if (same.invoice_id !== inv.id) throw new HttpError(409, 'Idempotency-Key was used for a different invoice'); return reply(same) }
  }
  const open = await openAttempt(inv.id)
  if (open) {
    if (open.amount === inv.payable) return reply(open)
    await query(`UPDATE payment_attempts SET status='expired', updated_at=now() WHERE id=$1`, [open.id]) // payable changed since
  }
  const order = await rzp.createOrder({ amountRupees: inv.payable, receipt: inv.number, notes: { invoice: inv.number } })
  try {
    const [a] = await query(`INSERT INTO payment_attempts (invoice_id, patient_id, provider, provider_order_id, amount, currency, idempotency_key)
                             VALUES ($1,$2,'razorpay',$3,$4,'INR',$5) RETURNING *`, [inv.id, req.user.id, order.id, inv.payable, key])
    await audit(req.user.id, 'payment_order_created', 'invoice', inv.id)
    reply(a)
  } catch (e) {
    if (!/uniq_open_attempt|uniq_attempt_idem|duplicate key/i.test(e.message)) throw e
    const winner = await openAttempt(inv.id) // a concurrent request created the order first; use it
    if (!winner) throw new HttpError(409, 'Please try again')
    reply(winner)
  }
}))

// Called by the browser after Checkout succeeds. It only carries identifiers: everything is re-verified here.
r.post('/:id/verify', auth('patient'), payLimit, wrap(async (req, res) => {
  requireRazorpay()
  const inv = await ownInvoice(req)
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig } = req.body ?? {}
  if (![orderId, paymentId].every((v) => ID.test(String(v ?? ''))) || typeof sig !== 'string' || sig.length > 200) throw new HttpError(400, 'Payment details are missing')
  const attempt = await one('SELECT * FROM payment_attempts WHERE provider_order_id=$1 AND invoice_id=$2 AND patient_id=$3', [orderId, inv.id, req.user.id])
  if (!attempt) throw new HttpError(404, 'Payment not found')
  if (!rzp.verifyCheckoutSignature(orderId, paymentId, sig)) {
    await audit(req.user.id, 'payment_bad_signature', 'invoice', inv.id)
    throw new HttpError(400, 'Payment could not be verified')
  }
  if (attempt.status !== 'paid') {
    const p = await rzp.fetchPayment(paymentId)
    if (p.order_id !== orderId) { await audit(req.user.id, 'payment_order_mismatch', 'invoice', inv.id); throw new HttpError(400, 'Payment could not be verified') }
    await applyPayment(attempt, p)
  }
  const now = await attemptById(attempt.id)
  res.json({ status: now.status, failureReason: now.failure_reason, invoice: await loadInvoice(inv.id) })
}))

// Customer closed Checkout. If the gateway already captured money for the order, settle instead of cancelling.
r.post('/:id/cancel', auth('patient'), payLimit, wrap(async (req, res) => {
  requireRazorpay()
  const inv = await ownInvoice(req)
  const open = await openAttempt(inv.id)
  if (open && open.patient_id === req.user.id) {
    const list = await rzp.fetchOrderPayments(open.provider_order_id)
    const paid = (list.items ?? []).find((p) => p.status === 'captured')
    if (paid) await applyPayment(open, paid)
    else await query(`UPDATE payment_attempts SET status='cancelled', updated_at=now() WHERE id=$1 AND status IN ('created','pending')`, [open.id])
  }
  const last = await one('SELECT * FROM payment_attempts WHERE invoice_id=$1 AND patient_id=$2 ORDER BY id DESC LIMIT 1', [inv.id, req.user.id])
  res.json({ status: last?.status ?? null, invoice: await loadInvoice(inv.id) })
}))

// Polling for "pending" payments: asks the gateway and reconciles.
r.get('/:id/payment-status', auth('patient'), payLimit, wrap(async (req, res) => {
  const inv = await ownInvoice(req)
  let a = await one('SELECT * FROM payment_attempts WHERE invoice_id=$1 AND patient_id=$2 ORDER BY id DESC LIMIT 1', [inv.id, req.user.id])
  if (a && ['created', 'pending'].includes(a.status) && rzp.isRazorpay()) {
    const list = await rzp.fetchOrderPayments(a.provider_order_id)
    const paid = (list.items ?? []).find((p) => p.status === 'captured')
    if (paid) { await applyPayment(a, paid); a = await attemptById(a.id) }
  }
  res.json({ status: a?.status ?? null, failureReason: a?.failure_reason ?? null, invoiceStatus: (await loadInvoice(inv.id)).status })
}))

// Payment history. Patients see their own; admins see everyone's (including "duplicate" = refund needed).
r.get('/transactions', auth('patient', 'admin'), wrap(async (req, res) => {
  const admin = req.user.role === 'admin'
  const params = [], where = []
  if (!admin) { params.push(req.user.id); where.push(`a.patient_id=$${params.length}`) }
  if (admin && req.query.status) { params.push(String(req.query.status).slice(0, 20)); where.push(`a.status=$${params.length}`) }
  res.json(await query(`
    SELECT a.id, i.number AS invoice_number, i.id AS invoice_id, a.amount, a.currency, a.status, a.failure_reason,
           a.provider, a.provider_order_id, a.provider_payment_id, a.created_at, a.completed_at, u.name AS patient_name
    FROM payment_attempts a JOIN invoices i ON i.id=a.invoice_id JOIN users u ON u.id=a.patient_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 200`, params))
}))

r.get('/:id/receipt.pdf', auth('patient', 'admin'), wrap(async (req, res) => {
  const inv = await loadInvoice(Number(req.params.id))
  if (!inv || (req.user.role === 'patient' && inv.patient_id !== req.user.id)) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'paid') throw new HttpError(409, 'A receipt is available once the invoice is paid')
  await audit(req.user.id, 'download', 'receipt', inv.id)
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="Receipt-${inv.number}.pdf"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
  res.send(await receiptPdf(inv))
}))

export default r
