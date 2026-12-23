import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { allergyHits } from '../healthprofile.js'
import { HttpError, wrap, auth, toId, apptCode } from '../util.js'
import { notify, audit } from '../services.js'

const r = Router()
r.use(auth('pharmacist', 'admin'))

const MED = `SELECT id, name, unit, price, stock, reorder_level, active, (stock <= reorder_level) AS low FROM medicines`

function medBody(b) {
  const name = String(b.name ?? '').trim()
  if (!name || name.length > 100) throw new HttpError(400, 'Medicine name is required (max 100 characters)')
  const price = Number(b.price), reorder = Number(b.reorder_level ?? 10)
  if (!Number.isInteger(price) || price < 0) throw new HttpError(400, 'Price must be a whole number of rupees (0 or more)')
  if (!Number.isInteger(reorder) || reorder < 0) throw new HttpError(400, 'Reorder level must be 0 or more')
  return { name, unit: String(b.unit ?? 'tablet').trim().slice(0, 20) || 'tablet', price, reorder }
}

r.get('/medicines', wrap(async (_req, res) => {
  res.json(await query(`${MED} ORDER BY active DESC, name`))
}))

r.post('/medicines', wrap(async (req, res) => {
  const m = medBody(req.body ?? {})
  const opening = Number(req.body?.stock ?? 0)
  if (!Number.isInteger(opening) || opening < 0) throw new HttpError(400, 'Opening stock must be 0 or more')
  try {
    const id = await tx(async (q) => {
      const [row] = await q('INSERT INTO medicines (name,unit,price,stock,reorder_level) VALUES ($1,$2,$3,$4,$5) RETURNING id', [m.name, m.unit, m.price, opening, m.reorder])
      if (opening) await q('INSERT INTO stock_movements (medicine_id,delta,reason,user_id) VALUES ($1,$2,$3,$4)', [row.id, opening, 'Opening stock', req.user.id])
      return row.id
    })
    res.status(201).json(await one(`${MED} WHERE id=$1`, [id]))
  } catch (e) {
    if (/duplicate key/i.test(e.message)) throw new HttpError(409, 'A medicine with this name already exists')
    throw e
  }
}))

r.put('/medicines/:id', wrap(async (req, res) => {
  const m = medBody(req.body ?? {})
  try {
    const rows = await query('UPDATE medicines SET name=$1, unit=$2, price=$3, reorder_level=$4, active=$5 WHERE id=$6 RETURNING id',
      [m.name, m.unit, m.price, m.reorder, req.body?.active !== false, Number(req.params.id)])
    if (!rows.length) throw new HttpError(404, 'Medicine not found')
  } catch (e) {
    if (/duplicate key/i.test(e.message)) throw new HttpError(409, 'A medicine with this name already exists')
    throw e
  }
  res.json(await one(`${MED} WHERE id=$1`, [Number(req.params.id)]))
}))

// Receive (+) or write off / adjust (-) stock. Never lets stock go below zero (atomic).
r.post('/medicines/:id/stock', wrap(async (req, res) => {
  const delta = Number(req.body?.delta)
  const reason = String(req.body?.reason ?? '').trim()
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) throw new HttpError(400, 'delta must be a non-zero whole number')
  if (!reason || reason.length > 200) throw new HttpError(400, 'A reason is required (e.g. "Supplier delivery", "Expired")')
  await tx(async (q) => {
    const upd = await q('UPDATE medicines SET stock = stock + $1 WHERE id=$2 AND stock + $1 >= 0 RETURNING id', [delta, Number(req.params.id)])
    if (!upd.length) {
      const exists = await q('SELECT 1 AS x FROM medicines WHERE id=$1', [Number(req.params.id)])
      throw new HttpError(exists.length ? 409 : 404, exists.length ? 'Stock cannot go below zero' : 'Medicine not found')
    }
    await q('INSERT INTO stock_movements (medicine_id,delta,reason,user_id) VALUES ($1,$2,$3,$4)', [Number(req.params.id), delta, reason, req.user.id])
  })
  res.json(await one(`${MED} WHERE id=$1`, [Number(req.params.id)]))
}))

r.get('/medicines/:id/movements', wrap(async (req, res) => {
  res.json(await query(`SELECT m.delta, m.reason, u.name AS by, to_char(m.created_at,'YYYY-MM-DD HH24:MI') AS at
    FROM stock_movements m LEFT JOIN users u ON u.id=m.user_id WHERE m.medicine_id=$1 ORDER BY m.id DESC LIMIT 100`, [Number(req.params.id)]))
}))

r.get('/summary', wrap(async (_req, res) => {
  const meds = await one(`SELECT count(*) FILTER (WHERE active AND stock <= reorder_level)::int AS low_stock, count(*) FILTER (WHERE active AND stock = 0)::int AS out_of_stock FROM medicines`)
  const waiting = await one(`SELECT count(*)::int AS n FROM consultations c WHERE c.finalized_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM prescription_items p WHERE p.consultation_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM dispensations x WHERE x.consultation_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM prescription_dismissals z WHERE z.consultation_id=c.id)`)
  const sales = await one(`SELECT count(*) FILTER (WHERE d.created_at >= date_trunc('day', now()))::int AS dispensed_today,
      coalesce(sum(t.total) FILTER (WHERE d.created_at >= date_trunc('day', now())), 0)::int AS sales_today,
      coalesce(sum(t.total) FILTER (WHERE d.created_at >= now() - interval '7 days'), 0)::int AS sales_7d
    FROM dispensations d LEFT JOIN LATERAL (SELECT sum(amount)::int AS total FROM invoice_items WHERE invoice_id = d.invoice_id) t ON true`)
  res.json({ waiting: waiting.n, ...meds, ...sales })
}))

// Finalized prescriptions waiting to be dispensed, oldest first. `q` searches patient, doctor or medicine.
r.get('/queue', wrap(async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 60)
  const cons = await query(`
    SELECT c.id, c.patient_id, c.appointment_id, a.code, to_char(a.date,'YYYY-MM-DD') AS date, pu.name AS patient_name, du.name AS doctor_name,
           floor(extract(epoch from (now() - c.finalized_at)) / 3600)::int AS age_hours
    FROM consultations c JOIN appointments a ON a.id=c.appointment_id
    JOIN users pu ON pu.id=c.patient_id JOIN doctors d ON d.id=c.doctor_id JOIN users du ON du.id=d.user_id
    WHERE c.finalized_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM prescription_items p WHERE p.consultation_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM dispensations x WHERE x.consultation_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM prescription_dismissals z WHERE z.consultation_id=c.id)
      ${q ? `AND (lower(pu.name) LIKE $1 OR lower(du.name) LIKE $1 OR EXISTS (SELECT 1 FROM prescription_items p WHERE p.consultation_id=c.id AND lower(p.medicine) LIKE $1))` : ''}
    ORDER BY c.finalized_at, c.id`, q ? [`%${q}%`] : [])
  if (!cons.length) return res.json([])
  const ids = cons.map((c) => Number(c.id)).join(',')
  const items = await query(`SELECT consultation_id, medicine, dosage, frequency, duration, instructions FROM prescription_items WHERE consultation_id IN (${ids}) ORDER BY id`)
  const prof = await query(`SELECT user_id, allergies FROM patient_profiles WHERE user_id IN (${[...new Set(cons.map((c) => Number(c.patient_id)))].join(',')})`)
  res.json(cons.map((c) => {
    const its = items.filter((i) => i.consultation_id === c.id)
    const allergies = prof.find((x) => x.user_id === c.patient_id)?.allergies ?? ''
    return { ...c, items: its, allergies, allergy_alerts: allergyHits(allergies, its.map((i) => i.medicine)) }
  }))
}))

// The pharmacy will not fill this prescription. It leaves the queue with a recorded reason; nothing is deleted.
r.post('/queue/:consultationId/dismiss', wrap(async (req, res) => {
  const reason = String(req.body?.reason ?? '').trim()
  if (reason.length < 3 || reason.length > 200) throw new HttpError(400, 'Please give a reason (3-200 characters)')
  const id = toId(req.params.consultationId)
  const c = await one(`SELECT c.id FROM consultations c WHERE c.id=$1 AND c.finalized_at IS NOT NULL`, [id])
  if (!c) throw new HttpError(404, 'Prescription not found')
  if (await one('SELECT 1 AS x FROM dispensations WHERE consultation_id=$1', [id])) throw new HttpError(409, 'This prescription has already been dispensed')
  try { await query('INSERT INTO prescription_dismissals (consultation_id, reason, user_id) VALUES ($1,$2,$3)', [id, reason, req.user.id]) }
  catch (e) { if (/duplicate key/i.test(e.message)) throw new HttpError(409, 'Already dismissed'); throw e }
  await audit(req.user.id, 'prescription_dismissed', 'consultation', id)
  res.json({ ok: true })
}))

// What has been dispensed, newest first.
r.get('/dispensed', wrap(async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 60)
  const rows = await query(`
    SELECT d.id, d.consultation_id, to_char(d.created_at,'YYYY-MM-DD HH24:MI') AS at, pu.name AS patient_name, du.name AS doctor_name, bu.name AS dispensed_by,
           i.number AS invoice_number, i.status AS invoice_status, t.total
    FROM dispensations d JOIN consultations c ON c.id=d.consultation_id JOIN users pu ON pu.id=c.patient_id
    JOIN doctors dr ON dr.id=c.doctor_id JOIN users du ON du.id=dr.user_id LEFT JOIN users bu ON bu.id=d.dispensed_by
    LEFT JOIN invoices i ON i.id=d.invoice_id
    LEFT JOIN LATERAL (SELECT sum(amount)::int AS total FROM invoice_items WHERE invoice_id=d.invoice_id) t ON true
    ${q ? `WHERE lower(pu.name) LIKE $1 OR lower(i.number) LIKE $1` : ''}
    ORDER BY d.id DESC LIMIT 100`, q ? [`%${q}%`] : [])
  if (!rows.length) return res.json([])
  const items = await query(`SELECT di.dispensation_id, m.name, di.quantity, di.unit_price FROM dispensation_items di JOIN medicines m ON m.id=di.medicine_id WHERE di.dispensation_id IN (${rows.map((x) => Number(x.id)).join(',')}) ORDER BY di.id`)
  res.json(rows.map((x) => ({ ...x, items: items.filter((i) => i.dispensation_id === x.id) })))
}))

// Dispense: decrement stock atomically, record the sale, create the pharmacy invoice. All-or-nothing.
r.post('/dispense/:consultationId', wrap(async (req, res) => {
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : []
  if (!lines.length || lines.length > 30) throw new HttpError(400, 'Add at least one line (max 30)')
  const clean = lines.map((l) => ({ medicineId: Number(l.medicineId), quantity: Number(l.quantity) }))
  if (clean.some((l) => !Number.isInteger(l.medicineId) || !Number.isInteger(l.quantity) || l.quantity <= 0 || l.quantity > 10000))
    throw new HttpError(400, 'Each line needs a medicine and a positive whole quantity')
  if (new Set(clean.map((l) => l.medicineId)).size !== clean.length) throw new HttpError(400, 'Each medicine may appear once per dispensing')

  const cons = await one(`SELECT c.id, c.appointment_id, c.patient_id, c.finalized_at FROM consultations c WHERE c.id=$1`, [Number(req.params.consultationId)])
  if (!cons || !cons.finalized_at) throw new HttpError(404, 'Prescription not found')

  let invoice
  try {
    invoice = await tx(async (q) => {
      const claim = await q('INSERT INTO dispensations (consultation_id, dispensed_by) VALUES ($1,$2) ON CONFLICT (consultation_id) DO NOTHING RETURNING id', [cons.id, req.user.id])
      if (!claim.length) throw new HttpError(409, 'This prescription has already been dispensed')
      const items = []
      for (const l of clean) {
        const upd = await q('UPDATE medicines SET stock = stock - $1 WHERE id=$2 AND active AND stock >= $1 RETURNING name, unit, price', [l.quantity, l.medicineId])
        if (!upd.length) {
          const m = (await q('SELECT name, stock, active FROM medicines WHERE id=$1', [l.medicineId]))[0]
          throw new HttpError(m ? 409 : 404, !m ? 'Medicine not found' : !m.active ? `${m.name} is inactive` : `Not enough stock for ${m.name} (have ${m.stock})`)
        }
        await q('INSERT INTO stock_movements (medicine_id,delta,reason,user_id) VALUES ($1,$2,$3,$4)', [l.medicineId, -l.quantity, `Dispensed (consultation ${cons.id})`, req.user.id])
        await q('INSERT INTO dispensation_items (dispensation_id,medicine_id,quantity,unit_price) VALUES ($1,$2,$3,$4)', [claim[0].id, l.medicineId, l.quantity, upd[0].price])
        items.push({ description: `${upd[0].name} × ${l.quantity}`, amount: upd[0].price * l.quantity })
      }
      const inv = (await q(`INSERT INTO invoices (number,appointment_id,patient_id,kind) VALUES ($1,$2,$3,'pharmacy') RETURNING id, number`,
        ['PH-' + apptCode().slice(4), cons.appointment_id, cons.patient_id]))[0]
      for (const it of items) await q('INSERT INTO invoice_items (invoice_id,description,amount) VALUES ($1,$2,$3)', [inv.id, it.description, it.amount])
      await q('UPDATE dispensations SET invoice_id=$1 WHERE id=$2', [inv.id, claim[0].id])
      return { ...inv, total: items.reduce((s, i) => s + i.amount, 0) }
    })
  } catch (e) {
    if (/uniq_invoice_kind/i.test(e.message)) throw new HttpError(409, 'A pharmacy invoice already exists for this visit')
    throw e
  }
  await audit(req.user.id, 'dispense', 'consultation', cons.id)
  await notify(cons.patient_id, 'pharmacy', 'Medicines dispensed', `Pharmacy invoice ${invoice.number} (₹${invoice.total}) is ready in Billing.`)
  res.status(201).json({ ok: true, invoice })
}))

export default r
