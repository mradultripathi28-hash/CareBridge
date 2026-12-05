import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth, apptCode } from '../util.js'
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

// Finalized prescriptions waiting to be dispensed.
r.get('/queue', wrap(async (_req, res) => {
  const cons = await query(`
    SELECT c.id, c.appointment_id, a.code, to_char(a.date,'YYYY-MM-DD') AS date, pu.name AS patient_name, du.name AS doctor_name
    FROM consultations c JOIN appointments a ON a.id=c.appointment_id
    JOIN users pu ON pu.id=c.patient_id JOIN doctors d ON d.id=c.doctor_id JOIN users du ON du.id=d.user_id
    WHERE c.finalized_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM prescription_items p WHERE p.consultation_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM dispensations x WHERE x.consultation_id=c.id)
    ORDER BY c.id`)
  if (!cons.length) return res.json([])
  const ids = cons.map((c) => Number(c.id)).join(',')
  const items = await query(`SELECT consultation_id, medicine, dosage, frequency, duration FROM prescription_items WHERE consultation_id IN (${ids}) ORDER BY id`)
  res.json(cons.map((c) => ({ ...c, items: items.filter((i) => i.consultation_id === c.id) })))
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
