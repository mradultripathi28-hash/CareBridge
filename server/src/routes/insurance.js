import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth, toId, isDate, todayStr } from '../util.js'
import { assertNoPaymentInProgress } from '../payments/attempts.js'
import { notify, audit } from '../services.js'
import { storage, readStored } from '../storage.js'
import { ADAPTERS, adapterFor } from '../insurance/adapters.js'
import { requireConsent } from '../consent.js'

const SHARING_MSG = 'To send a claim we need your agreement to share your claim details and documents with your insurer.'

const r = Router()
const event = (claimId, ev, actor, amount = null, detail = '') =>
  query('INSERT INTO claim_events (claim_id,event,actor_user_id,amount,detail) VALUES ($1,$2,$3,$4,$5)', [claimId, ev, actor ?? null, amount, String(detail).slice(0, 500)])

const POLICY_SELECT = `SELECT id, provider_id, provider, policy_number, member_id, to_char(valid_until,'YYYY-MM-DD') AS valid_until FROM insurance_policies`
const CLAIM_SELECT = `
  SELECT c.id, c.invoice_id, c.claimed_amount, c.approved_amount, c.status, c.note, c.settled_amount, c.policy_id, p.provider_id,
         CASE WHEN c.status='approved' AND c.approved_amount < c.claimed_amount THEN 'partially_approved' ELSE c.status END AS outcome,
         (SELECT count(*)::int FROM claim_documents d WHERE d.claim_id=c.id) AS documents,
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
  if ((!provider && !b.provider_id) || provider.length > 100) throw new HttpError(400, 'Insurance provider is required (max 100 characters)')
  if (!/^[A-Za-z0-9\-/]{4,40}$/.test(policy)) throw new HttpError(400, 'Policy number must be 4-40 letters, digits, - or /')
  if (member.length > 40) throw new HttpError(400, 'Member ID is too long')
  if (!isDate(b.valid_until)) throw new HttpError(400, 'Valid-until date is required')
  let providerId = null, providerName = provider
  if (b.provider_id) {
    const pr = await one('SELECT id, name FROM insurance_providers WHERE id=$1 AND active', [Number(b.provider_id)])
    if (!pr) throw new HttpError(400, 'Choose an insurer from the list')
    providerId = pr.id; providerName = pr.name
  }
  await query(`INSERT INTO insurance_policies (user_id,provider,provider_id,policy_number,member_id,valid_until) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (user_id) DO UPDATE SET provider=$2, provider_id=$3, policy_number=$4, member_id=$5, valid_until=$6`, [req.user.id, providerName, providerId, policy, member, b.valid_until])
  res.json(await one(`${POLICY_SELECT} WHERE user_id=$1`, [req.user.id]))
}))

// Patient submits a claim against an unpaid invoice.
r.post('/claims', auth('patient'), wrap(async (req, res) => {
  const inv = await one(`SELECT i.id, i.number, i.status, i.patient_id,
      coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)::int AS total FROM invoices i WHERE i.id=$1`, [toId(req.body?.invoiceId)])
  if (!inv || inv.patient_id !== req.user.id) throw new HttpError(404, 'Invoice not found')
  if (inv.status !== 'unpaid') throw new HttpError(409, `Invoice is ${inv.status}`)
  await assertNoPaymentInProgress(inv.id)
  const pol = await one(`${POLICY_SELECT} WHERE user_id=$1`, [req.user.id])
  if (!pol) throw new HttpError(400, 'Add your insurance policy first')
  if (pol.valid_until < todayStr()) throw new HttpError(400, 'Your insurance policy has expired')
  const amount = req.body?.claimedAmount === undefined ? inv.total : Number(req.body.claimedAmount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > inv.total) throw new HttpError(400, `Claim amount must be between 1 and ${inv.total}`)
  await requireConsent(req.user.id, 'insurance_sharing', SHARING_MSG)
  try {
    const [c] = await query(`INSERT INTO insurance_claims (invoice_id,policy_id,claimed_amount) VALUES ($1,$2,$3) RETURNING id`, [inv.id, pol.id, amount])
    const prov = pol.provider_id ? await one('SELECT adapter FROM insurance_providers WHERE id=$1', [pol.provider_id]) : null
    const sent = await adapterFor(prov?.adapter).submit({ id: c.id })
    await event(c.id, 'submitted', req.user.id, amount, sent.mode === 'manual' ? 'Sent for review by the clinic' : '')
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
  await event(c.id, decision === 'reject' ? 'rejected' : approved < c.claimed_amount ? 'partially_approved' : 'approved', req.user.id, approved, String(note ?? ''))
  await notify(c.patient_id, 'claim', `Insurance claim ${decision === 'approve' ? 'approved' : 'rejected'}`,
    decision === 'approve' ? `₹${approved} of ${c.invoice_number} will be covered by ${c.provider}.` : `${c.invoice_number}: ${note || 'no reason given'}.`)
  res.json(await one(`${CLAIM_SELECT} WHERE c.id=$1`, [c.id]))
}))

// ---------- providers ----------
const PROVIDER_SELECT = `SELECT p.id, p.name, p.adapter, p.active, (SELECT count(*)::int FROM insurance_policies x WHERE x.provider_id=p.id) AS policies FROM insurance_providers p`

r.get('/providers', auth('patient', 'admin'), wrap(async (req, res) => {
  const admin = req.user.role === 'admin'
  res.json({
    providers: await query(`${PROVIDER_SELECT} ${admin ? '' : 'WHERE p.active'} ORDER BY lower(p.name)`),
    adapters: Object.entries(ADAPTERS).map(([id, a]) => ({ id, label: a.label })),
  })
}))

r.post('/providers', auth('admin'), wrap(async (req, res) => {
  const name = String(req.body?.name ?? '').trim(), adapter = String(req.body?.adapter ?? 'manual')
  if (!name || name.length > 100) throw new HttpError(400, 'Name is required (max 100 characters)')
  if (!ADAPTERS[adapter]) throw new HttpError(400, 'That integration is not available. Only manual review is implemented.')
  try {
    const [p] = await query('INSERT INTO insurance_providers (name, adapter) VALUES ($1,$2) RETURNING id', [name, adapter])
    await audit(req.user.id, 'insurer_added', 'insurance_provider', p.id)
    res.status(201).json(await one(`${PROVIDER_SELECT} WHERE p.id=$1`, [p.id]))
  } catch (e) {
    if (/uniq_provider_name|duplicate key/i.test(e.message)) throw new HttpError(409, 'An insurer with this name already exists')
    throw e
  }
}))

// Deactivating hides an insurer from new policies; existing policies and claims are untouched.
r.patch('/providers/:id', auth('admin'), wrap(async (req, res) => {
  const id = Number(req.params.id), b = req.body ?? {}
  if (!(await one('SELECT 1 AS x FROM insurance_providers WHERE id=$1', [id]))) throw new HttpError(404, 'Insurer not found')
  if (b.active !== undefined) {
    if (typeof b.active !== 'boolean') throw new HttpError(400, 'active must be true or false')
    await query('UPDATE insurance_providers SET active=$1 WHERE id=$2', [b.active, id])
    await audit(req.user.id, b.active ? 'insurer_activated' : 'insurer_deactivated', 'insurance_provider', id)
  }
  res.json(await one(`${PROVIDER_SELECT} WHERE p.id=$1`, [id]))
}))

// ---------- timeline, documents, settlement ----------
const loadClaim = async (req) => {
  const c = await one(`${CLAIM_SELECT} WHERE c.id=$1`, [Number(req.params.id)])
  if (!c || (req.user.role === 'patient' && c.patient_id !== req.user.id)) throw new HttpError(404, 'Claim not found')
  return c
}

r.get('/claims/:id/timeline', auth('patient', 'admin'), wrap(async (req, res) => {
  const c = await loadClaim(req)
  const events = await query(`SELECT e.id, e.event, e.amount, e.detail, e.created_at, coalesce(u.role,'system') AS actor
    FROM claim_events e LEFT JOIN users u ON u.id=e.actor_user_id WHERE e.claim_id=$1 ORDER BY e.id`, [c.id])
  res.json({ claim: c, events: req.user.role === 'admin' ? events : events.filter((e) => e.event !== 'settlement_received') })
}))

const DOC_TYPES = { 'application/pdf': 1, 'image/png': 1, 'image/jpeg': 1 }
const MAX_DOC_BYTES = 1.5 * 1024 * 1024
const MAX_DOCS = 5

r.get('/claims/:id/documents', auth('patient', 'admin'), wrap(async (req, res) => {
  const c = await loadClaim(req)
  res.json(await query(`SELECT id, file_name, file_type, size, created_at FROM claim_documents WHERE claim_id=$1 ORDER BY id`, [c.id]))
}))

// Patients attach supporting papers (bills, discharge summary, policy card) while the claim is still under review.
r.post('/claims/:id/documents', auth('patient'), wrap(async (req, res) => {
  const c = await loadClaim(req)
  if (c.status !== 'submitted') throw new HttpError(409, 'Documents can only be added while the claim is under review')
  await requireConsent(req.user.id, 'insurance_sharing', SHARING_MSG)
  const f = req.body?.file ?? {}
  if (!DOC_TYPES[f.type]) throw new HttpError(400, 'Only PDF, PNG or JPEG files are allowed')
  const b64 = String(f.data ?? '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new HttpError(400, 'Invalid file data')
  const bytes = Math.floor(b64.length * 0.75)
  if (bytes > MAX_DOC_BYTES) throw new HttpError(413, 'File is too large (max 1.5 MB)')
  if ((await one('SELECT count(*)::int AS n FROM claim_documents WHERE claim_id=$1', [c.id])).n >= MAX_DOCS) throw new HttpError(409, `At most ${MAX_DOCS} documents per claim`)
  const name = String(f.name ?? 'document').replace(/[^\w.\- ]/g, '_').slice(0, 100)
  const store = storage()
  const key = store ? await store.put(Buffer.from(b64, 'base64')) : null
  const [d] = await query(`INSERT INTO claim_documents (claim_id,file_name,file_type,size,file_data,file_key,uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,file_name,file_type,size,created_at`,
    [c.id, name, f.type, bytes, key ? null : b64, key, req.user.id])
  await event(c.id, 'document_added', req.user.id, null, name)
  for (const a of await query(`SELECT id FROM users WHERE role='admin'`)) await notify(a.id, 'claim', 'Claim document added', `${c.invoice_number}: ${name}`)
  res.status(201).json(d)
}))

r.get('/claims/:id/documents/:docId', auth('patient', 'admin'), wrap(async (req, res) => {
  const c = await loadClaim(req)
  const d = await one('SELECT * FROM claim_documents WHERE id=$1 AND claim_id=$2', [Number(req.params.docId), c.id])
  if (!d) throw new HttpError(404, 'File not found')
  await audit(req.user.id, 'download', 'claim_document', d.id)
  res.set({ 'Content-Type': d.file_type, 'Content-Disposition': `attachment; filename="${d.file_name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
  res.send(d.file_key ? await readStored(d.file_key) : Buffer.from(d.file_data, 'base64'))
}))

// Admin records money received from the insurer against an approved claim (can be paid in parts).
r.post('/claims/:id/settle', auth('admin'), wrap(async (req, res) => {
  const amount = Number(req.body?.amount), ref = String(req.body?.reference ?? '').trim().slice(0, 100)
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, 'Amount must be a whole number of rupees')
  if (!ref) throw new HttpError(400, 'Enter the insurer payment reference')
  const done = await query(`UPDATE insurance_claims SET settled_amount = settled_amount + $1, last_settled_at=now()
    WHERE id=$2 AND status='approved' AND settled_amount + $1 <= approved_amount RETURNING id`, [amount, Number(req.params.id)])
  if (!done.length) {
    const c = await one('SELECT status, approved_amount, settled_amount FROM insurance_claims WHERE id=$1', [Number(req.params.id)])
    if (!c) throw new HttpError(404, 'Claim not found')
    throw new HttpError(409, c.status !== 'approved' ? 'Only approved claims can be settled' : `Only ${c.approved_amount - c.settled_amount} is still outstanding on this claim`)
  }
  await event(done[0].id, 'settlement_received', req.user.id, amount, ref)
  await audit(req.user.id, 'claim_settlement', 'insurance_claim', done[0].id)
  res.json(await one(`${CLAIM_SELECT} WHERE c.id=$1`, [done[0].id]))
}))

// Money the insurers still owe the clinic, by insurer, with the oldest unpaid approvals.
r.get('/reconciliation', auth('admin'), wrap(async (_req, res) => {
  const byProvider = await query(`SELECT p.provider, count(*)::int AS claims,
      count(*) FILTER (WHERE c.status='submitted')::int AS pending,
      coalesce(sum(c.claimed_amount),0)::int AS claimed,
      coalesce(sum(c.approved_amount) FILTER (WHERE c.status='approved'),0)::int AS approved,
      coalesce(sum(c.settled_amount) FILTER (WHERE c.status='approved'),0)::int AS settled,
      (coalesce(sum(c.approved_amount) FILTER (WHERE c.status='approved'),0) - coalesce(sum(c.settled_amount) FILTER (WHERE c.status='approved'),0))::int AS outstanding
    FROM insurance_claims c JOIN insurance_policies p ON p.id=c.policy_id GROUP BY p.provider ORDER BY outstanding DESC, p.provider`)
  const open = await query(`SELECT c.id, i.number AS invoice_number, p.provider, c.approved_amount, c.settled_amount,
      (c.approved_amount - c.settled_amount)::int AS outstanding, (current_date - c.decided_at::date)::int AS days
    FROM insurance_claims c JOIN invoices i ON i.id=c.invoice_id JOIN insurance_policies p ON p.id=c.policy_id
    WHERE c.status='approved' AND c.settled_amount < c.approved_amount ORDER BY c.decided_at LIMIT 100`)
  res.json({ byProvider, open })
}))

export default r
