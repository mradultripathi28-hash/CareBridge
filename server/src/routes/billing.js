import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { notify, paymentProvider } from '../services.js'

const r = Router()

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
  // Adding a charge after a claim was filed would make the claimed/approved amounts stale.
  if (await one(`SELECT 1 AS x FROM insurance_claims WHERE invoice_id=$1 AND status IN ('submitted','approved')`, [inv.id]))
    throw new HttpError(409, 'This invoice has an active insurance claim and can no longer be changed')
  await query('INSERT INTO invoice_items (invoice_id,description,amount) VALUES ($1,$2,$3)', [inv.id, String(description).trim(), amt])
  res.json((await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [inv.id])))[0])
}))

r.post('/:id/void', auth('admin'), wrap(async (req, res) => {
  const done = await query(`UPDATE invoices SET status='void' WHERE id=$1 AND status='unpaid' RETURNING id`, [Number(req.params.id)])
  if (!done.length) throw new HttpError(409, 'Only unpaid invoices can be voided')
  res.json({ ok: true })
}))

// Pay in full. Patients pay online through the provider; admin/reception records offline payments.
r.post('/:id/pay', auth('patient', 'admin'), wrap(async (req, res) => {
  const inv = (await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [Number(req.params.id)])))[0]
  if (!inv || (req.user.role === 'patient' && inv.patient_id !== req.user.id)) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is already ${inv.status}`)
  if (inv.total <= 0) throw new HttpError(409, 'Nothing to pay on this invoice')
  if (inv.claim_status === 'submitted') throw new HttpError(409, 'An insurance claim is under review for this invoice; payment opens once it is decided')

  // Patient pays what insurance does not cover. A fully covered invoice is settled by the clinic.
  let method, txnId
  if (req.user.role === 'patient') {
    if (inv.payable === 0) throw new HttpError(409, 'This invoice is fully covered by insurance; the clinic will settle it')
    const charge = await paymentProvider().charge({ amount: inv.payable, reference: inv.number })
    if (!charge.ok) throw new HttpError(402, 'Payment was declined')
    method = 'online'; txnId = charge.txnId
  } else {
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
  await notify(inv.patient_id, 'billing', 'Payment received', `Receipt for ${inv.number}: ₹${inv.payable} paid (${method}).`)
  res.json((await withDetails(await query(`${INV_SELECT} WHERE i.id=$1`, [inv.id])))[0])
}))

export default r
