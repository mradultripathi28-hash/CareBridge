import { Router } from 'express'
import { query } from '../db.js'
import { HttpError, wrap, auth, isDate, todayStr } from '../util.js'
import { sendReminders } from '../services.js'

const r = Router()
r.use(auth('admin'))

function range(req) {
  const to = req.query.to ?? todayStr()
  const d = new Date(); d.setUTCDate(d.getUTCDate() - 29)
  const from = req.query.from ?? d.toISOString().slice(0, 10)
  if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'from/to must be YYYY-MM-DD')
  if (from > to) throw new HttpError(400, '"from" must not be after "to"')
  return [from, to]
}

r.get('/', wrap(async (req, res) => {
  const [from, to] = range(req)
  const p = [from, to]
  const paid = `i.status='paid' AND i.paid_at::date BETWEEN $1 AND $2`
  const [summary] = await query(`
    SELECT coalesce(sum((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id)) FILTER (WHERE ${paid}),0)::int AS revenue,
           count(*) FILTER (WHERE ${paid})::int AS paid_invoices,
           coalesce(sum((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id)) FILTER (WHERE i.status='unpaid'),0)::int AS outstanding,
           count(*) FILTER (WHERE i.status='unpaid')::int AS unpaid_invoices
    FROM invoices i`, p)
  const by_day = await query(`SELECT to_char(i.paid_at,'YYYY-MM-DD') AS day, sum(it.amount)::int AS revenue
    FROM invoices i JOIN invoice_items it ON it.invoice_id=i.id WHERE ${paid} GROUP BY 1 ORDER BY 1`, p)
  const by_doctor = await query(`SELECT du.name, count(DISTINCT i.id)::int AS visits, sum(it.amount)::int AS revenue
    FROM invoices i JOIN invoice_items it ON it.invoice_id=i.id JOIN appointments a ON a.id=i.appointment_id
    JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id WHERE ${paid} GROUP BY du.name ORDER BY revenue DESC`, p)
  const by_department = await query(`SELECT dep.name, sum(it.amount)::int AS revenue
    FROM invoices i JOIN invoice_items it ON it.invoice_id=i.id JOIN appointments a ON a.id=i.appointment_id
    JOIN doctors d ON d.id=a.doctor_id JOIN departments dep ON dep.id=d.department_id WHERE ${paid} GROUP BY dep.name ORDER BY revenue DESC`, p)
  const appt_status = await query(`SELECT status, count(*)::int AS count FROM appointments WHERE date BETWEEN $1 AND $2 GROUP BY status ORDER BY status`, p)
  const [labs] = await query(`SELECT count(*) FILTER (WHERE status='requested')::int AS pending, count(*) FILTER (WHERE status='completed')::int AS completed FROM lab_requests`)
  res.json({ from, to, ...summary, by_day, by_doctor, by_department, appt_status, labs })
}))

// CSV cells beginning with = + - @ are prefixed so spreadsheets don't execute them as formulas.
const cell = (v) => {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

r.get('/invoices.csv', wrap(async (req, res) => {
  const [from, to] = range(req)
  const rows = await query(`SELECT i.number, to_char(i.created_at,'YYYY-MM-DD') AS date, pu.name AS patient, du.name AS doctor, i.status,
      coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)::int AS total,
      coalesce((SELECT method FROM payments WHERE invoice_id=i.id),'') AS method
    FROM invoices i JOIN users pu ON pu.id=i.patient_id JOIN appointments a ON a.id=i.appointment_id
    JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id
    WHERE i.created_at::date BETWEEN $1 AND $2 ORDER BY i.id`, [from, to])
  const head = ['Invoice', 'Date', 'Patient', 'Doctor', 'Status', 'Total (INR)', 'Payment method']
  const csv = [head, ...rows.map((x) => [x.number, x.date, x.patient, x.doctor, x.status, x.total, x.method])].map((row) => row.map(cell).join(',')).join('\r\n')
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="invoices_${from}_${to}.csv"` })
  res.send(csv)
}))

r.post('/reminders/run', wrap(async (_req, res) => {
  res.json({ sent: await sendReminders() })
}))

export default r
