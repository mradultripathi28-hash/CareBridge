import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth, isDate, todayStr } from '../util.js'
import { assertNoPaymentInProgress } from '../payments/attempts.js'
import { notify } from '../services.js'

const r = Router()

const POLICY_SELECT = `SELECT id, provider, policy_number, member_id, to_char(valid_until,'YYYY-MM-DD') AS valid_until FROM insurance_policies`
const CLAIM_SELECT = `
  SELECT c.id, c.invoice_id, c.claimed_amount, c.approved_amount, c.status, c.note,
         to_char(c.created_at,'YYYY-MM-DD') AS date, i.number AS invoice_number, i.patient_id,
         pu.name AS patient_name, p.provider, p.policy_number, p.member_id,
         coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)::int AS invoice_total
  FROM insurance_claims c JOIN invoices i ON i.id=c.invoice_id JOIN users pu ON pu.id=i.patient_id
  JOIN insurance_policies p ON p.id=c.policy_id`

r.get('/policy', auth('patient'), wrap(async (req, res) => {
  res.json(await one(`${POLICY_SELECT} WHERE user_id=$1`, [req.user.id]))
}))

r.put('/policy', auth('patient'), wrap(async (req, res) => {
  const b = req.body ?? {}
  const provider = String(b.provider ?? '').trim(), policy = String(b.policy_number ?? '').trim(), member = String(b.member_id ?? '').trim()
  if (!provider || provider.length > 100) throw new HttpError(400, 'Insurance provider is required (max 100 characters)')
  if (!/^[A-Za-z0-9\-/]{4,40}$/.test(policy)) throw new HttpError(400, 'Policy number must be 4-40 letters, digits, - or /')
  if (member.length > 40) throw new HttpError(400, 'Member ID is too long')
  if (!isDate(b.valid_until)) throw new HttpError(400, 'Valid-until date is required')
  await query(`INSERT INTO insurance_policies (user_id,provider,policy_number,member_id,valid_until) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (user_id) DO UPDATE SET provider=$2, policy_number=$3, member_id=$4, valid_until=$5`, [req.user.id, provider, policy, member, b.valid_until])
  res.json(await one(`${POLICY_SELECT} WHERE user_id=$1`, [req.user.id]))
}))

// Patient submits a claim against an unpaid invoice.
r.post('/claims', auth('patient'), wrap(async (req, res) => {
  const inv = await one(`SELECT i.id, i.number, i.status, i.patient_id,
      coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)::int AS total FROM invoices i WHERE i.id=$1`, [Number(req.body?.invoiceId)])
  if (!inv || inv.patient_id !== req.user.id) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is ${inv.status}`)
  await assertNoPaymentInProgress(inv.id)
  const pol = await one(`${POLICY_SELECT} WHERE user_id=$1`, [req.user.id])
  if (!pol) throw new HttpError(400, 'Add your insurance policy first')
  if (pol.valid_until < todayStr()) throw new HttpError(400, 'Your insurance policy has expired')
  const amount = req.body?.claimedAmount === undefined ? inv.total : Number(req.body.claimedAmount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > inv.total) throw new HttpError(400, `Claim amount must be between 1 and ${inv.total}`)
  try {
    const [c] = await query(`INSERT INTO insurance_claims (invoice_id,policy_id,claimed_amount) VALUES ($1,$2,$3) RETURNING id`, [inv.id, pol.id, amount])
    for (const a of await query(`SELECT id FROM users WHERE role='admin'`)) await notify(a.id, 'claim', 'New insurance claim', `${inv.number}: ₹${amount} claimed.`)
    res.status(201).json(await one(`${CLAIM_SELECT} WHERE c.id=$1`, [c.id]))
  } catch (e) {
    if (/uniq_active_claim|duplicate key/i.test(e.message)) throw new HttpError(409, 'This invoice already has an active claim')
    throw e
  }
}))

r.get('/claims/mine', auth('patient'), wrap(async (req, res) => {
  res.json(await query(`${CLAIM_SELECT} WHERE i.patient_id=$1 ORDER BY c.id DESC`, [req.user.id]))
}))

r.get('/claims', auth('admin'), wrap(async (req, res) => {
  const s = req.query.status
  res.json(s ? await query(`${CLAIM_SELECT} WHERE c.status=$1 ORDER BY c.id DESC LIMIT 200`, [String(s)])
    : await query(`${CLAIM_SELECT} ORDER BY c.id DESC LIMIT 200`))
}))

// Admin decides a claim. Approved amount reduces what the patient must pay on the invoice.
r.post('/claims/:id/decide', auth('admin'), wrap(async (req, res) => {
  const { decision, note } = req.body ?? {}
  if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, 'decision must be approve or reject')
  const c = await one(`${CLAIM_SELECT} WHERE c.id=$1`, [Number(req.params.id)])
  if (!c) throw new HttpError(404, 'Claim not found')
  const inv = await one('SELECT status FROM invoices WHERE id=$1', [c.invoice_id])
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is ${inv.status}`)
  let approved = 0
  if (decision === 'approve') {
    approved = req.body?.approvedAmount === undefined ? c.claimed_amount : Number(req.body.approvedAmount)
    if (!Number.isInteger(approved) || approved <= 0 || approved > c.claimed_amount) throw new HttpError(400, `Approved amount must be between 1 and ${c.claimed_amount}`)
  }
  const done = await query(`UPDATE insurance_claims SET status=$1, approved_amount=$2, note=$3, decided_at=now() WHERE id=$4 AND status='submitted' RETURNING id`,
    [decision === 'approve' ? 'approved' : 'rejected', approved, String(note ?? '').slice(0, 500), c.id])
  if (!done.length) throw new HttpError(409, 'This claim has already been decided')
  await notify(c.patient_id, 'claim', `Insurance claim ${decision === 'approve' ? 'approved' : 'rejected'}`,
    decision === 'approve' ? `₹${approved} of ${c.invoice_number} will be covered by ${c.provider}.` : `${c.invoice_number}: ${note || 'no reason given'}.`)
  res.json(await one(`${CLAIM_SELECT} WHERE c.id=$1`, [c.id]))
}))

export default r
