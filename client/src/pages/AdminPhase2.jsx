import { useState } from 'react'
import { download, post } from '../api.js'
import { useFetch, Loading, ErrorMsg, Modal, Stat, fmtDate, inr, todayISO } from '../ui.jsx'
import { printReceipt } from '../print.js'

const MAX_FILE = 1.5 * 1024 * 1024
const readB64 = (file) => new Promise((res, rej) => {
  const fr = new FileReader()
  fr.onload = () => res(String(fr.result).split(',')[1])
  fr.onerror = () => rej(new Error('Could not read the file'))
  fr.readAsDataURL(file)
})

export function LabQueue() {
  const [status, setStatus] = useState('requested')
  const { data, error, loading, reload } = useFetch(`/lab/queue${status ? `?status=${status}` : ''}`)
  const [target, setTarget] = useState(null)
  const [msg, setMsg] = useState('')
  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="ls">Show</label>
          <select id="ls" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="requested">Awaiting result</option><option value="completed">Completed</option><option value="">All</option>
          </select></div>
      </div>
      <ErrorMsg>{msg}</ErrorMsg>
      {loading || error ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Nothing here.</p> : (
        <ul>
          {data.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
              <div><p className="font-semibold">{l.test_name} <span className="font-normal text-gray-500">· {l.patient_name}</span></p>
                <p className="text-sm text-gray-500">Requested by {l.doctor_name}{l.notes ? ` · ${l.notes}` : ''}</p>
                {l.result_text && <p className="mt-1 text-sm whitespace-pre-wrap">{l.result_text}</p>}</div>
              <div className="flex gap-2">
                {l.has_file && <button className="btn-ghost" onClick={() => download(`/lab/${l.id}/file`, l.file_name).catch((e) => setMsg(e.message))}>File</button>}
                {l.status === 'requested' && <button className="btn" onClick={() => setTarget(l)}>Enter result</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {target && <ResultModal l={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); reload() }} />}
    </section>
  )
}

function ResultModal({ l, onClose, onDone }) {
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const pick = (e) => {
    const f = e.target.files[0]
    setErr('')
    if (!f) return setFile(null)
    if (!['application/pdf', 'image/png', 'image/jpeg'].includes(f.type)) { e.target.value = ''; return setErr('Only PDF, PNG or JPEG files are allowed.') }
    if (f.size > MAX_FILE) { e.target.value = ''; return setErr('File is too large (max 1.5 MB).') }
    setFile(f)
  }
  const save = async () => {
    setErr(''); setBusy(true)
    try {
      const body = { resultText: text }
      if (file) body.file = { name: file.name, type: file.type, data: await readB64(file) }
      await post(`/lab/${l.id}/result`, body); onDone()
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={`${l.test_name} — ${l.patient_name}`} onClose={onClose}>
      <div className="space-y-3">
        <div><label className="label" htmlFor="rt">Result / findings</label><textarea id="rt" rows={4} maxLength={4000} className="input" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <div><label className="label" htmlFor="rf">Report file (PDF, PNG or JPEG, max 1.5 MB)</label><input id="rf" type="file" accept="application/pdf,image/png,image/jpeg" onChange={pick} className="text-sm" /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn" disabled={busy || (!text.trim() && !file)} onClick={save}>{busy ? 'Saving…' : 'Publish result'}</button></div>
      </div>
    </Modal>
  )
}

export function BillingAdmin() {
  const [status, setStatus] = useState('unpaid')
  const { data, error, loading, reload } = useFetch(`/billing${status ? `?status=${status}` : ''}`)
  const [msg, setMsg] = useState('')
  const [add, setAdd] = useState(null)
  const run = async (fn) => { setMsg(''); try { await fn(); reload() } catch (e) { setMsg(e.message); reload() } }
  return (
    <section className="card">
      <div className="mb-4"><label className="label" htmlFor="bs">Show</label>
        <select id="bs" className="input max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="unpaid">Unpaid</option><option value="paid">Paid</option><option value="void">Void</option><option value="">All</option>
        </select></div>
      <ErrorMsg>{msg}</ErrorMsg>
      {loading || error ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No invoices.</p> : (
        <ul>
          {data.map((inv) => (
            <li key={inv.id} className="border-b border-gray-100 py-3 last:border-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><p className="font-semibold">{inv.number} · {inv.patient_name}</p>
                  <p className="text-sm text-gray-500">{inv.doctor_name} · {fmtDate(inv.visit_date)} · {inv.items.map((i) => `${i.description} ${inr(i.amount)}`).join(', ')}</p></div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{inr(inv.total)}</strong>
                  <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold capitalize">{inv.status}</span>
                  {inv.payment && <span className="text-xs text-gray-500">{inv.payment.method}</span>}
                  {inv.status === 'unpaid' && <>
                    <button className="btn-ghost" onClick={() => setAdd(inv)}>+ Charge</button>
                    {['cash', 'card', 'upi'].map((m) => <button key={m} className="btn" onClick={() => run(() => post(`/billing/${inv.id}/pay`, { method: m }))}>Paid: {m}</button>)}
                    <button className="btn-danger" onClick={() => window.confirm(`Void ${inv.number}?`) && run(() => post(`/billing/${inv.id}/void`))}>Void</button>
                  </>}
                  <button className="btn-ghost" onClick={() => printReceipt(inv) || setMsg('Allow pop-ups to print.')}>Print</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {add && <ChargeModal inv={add} onClose={() => setAdd(null)} onDone={() => { setAdd(null); reload() }} />}
    </section>
  )
}

function ChargeModal({ inv, onClose, onDone }) {
  const [f, setF] = useState({ description: '', amount: '' })
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault(); setErr('')
    try { await post(`/billing/${inv.id}/items`, { description: f.description, amount: Number(f.amount) }); onDone() } catch (ex) { setErr(ex.message) }
  }
  return (
    <Modal title={`Add charge to ${inv.number}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <div><label className="label" htmlFor="cd">Description</label><input id="cd" required className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <div><label className="label" htmlFor="ca">Amount (₹)</label><input id="ca" type="number" min="0" step="1" required className="input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn">Add</button></div>
      </form>
    </Modal>
  )
}

export function Reports() {
  const d = new Date(); d.setDate(d.getDate() - 29)
  const [from, setFrom] = useState(d.toISOString().slice(0, 10))
  const [to, setTo] = useState(todayISO())
  const valid = from && to && from <= to
  const { data, error, loading, reload } = useFetch(valid ? `/admin/reports?from=${from}&to=${to}` : null)
  const [msg, setMsg] = useState('')
  const [ran, setRan] = useState('')
  const max = (rows, k) => Math.max(1, ...rows.map((r) => r[k]))
  return (
    <div className="space-y-6">
      <section className="card flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="rfrom">From</label><input id="rfrom" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="rto">To</label><input id="rto" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <button className="btn-ghost" disabled={!valid} onClick={() => download(`/admin/reports/invoices.csv?from=${from}&to=${to}`, 'invoices.csv').catch((e) => setMsg(e.message))}>Export invoices (CSV)</button>
        <button className="btn-ghost" onClick={() => post('/admin/reports/reminders/run').then((r) => setRan(`Reminders sent: ${r.sent}`)).catch((e) => setMsg(e.message))}>Send tomorrow's reminders</button>
        {ran && <span className="text-sm text-green-700">{ran}</span>}
      </section>
      {!valid && <ErrorMsg>"From" must be on or before "To".</ErrorMsg>}
      <ErrorMsg>{msg}</ErrorMsg>
      {valid && (loading || error ? <Loading error={error} retry={reload} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Revenue (paid)" value={inr(data.revenue)} hint={`${data.paid_invoices} invoices`} />
            <Stat label="Outstanding" value={inr(data.outstanding)} hint={`${data.unpaid_invoices} unpaid invoices`} />
            <Stat label="Lab tests pending" value={data.labs.pending} hint={`${data.labs.completed} completed`} />
            <Stat label="Appointments" value={data.appt_status.reduce((s, r) => s + r.count, 0)} hint={data.appt_status.map((r) => `${r.count} ${r.status}`).join(' · ')} />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Bars title="Revenue by doctor" rows={data.by_doctor.map((r) => ({ label: `${r.name} (${r.visits})`, v: r.revenue }))} />
            <Bars title="Revenue by department" rows={data.by_department.map((r) => ({ label: r.name, v: r.revenue }))} />
          </div>
          <section className="card">
            <h2 className="mb-3 font-semibold text-brand">Daily revenue</h2>
            {data.by_day.length === 0 ? <p className="text-sm text-gray-500">No payments in this range.</p> : (
              <div className="flex h-40 items-end gap-1 overflow-x-auto">
                {data.by_day.map((r) => (
                  <div key={r.day} className="flex min-w-8 flex-1 flex-col items-center justify-end gap-1" title={`${r.day}: ${inr(r.revenue)}`}>
                    <span className="text-[10px] font-semibold">{inr(r.revenue)}</span>
                    <div className="w-full rounded-t bg-brand" style={{ height: `${(r.revenue / max(data.by_day, 'revenue')) * 100}%`, minHeight: 4 }} />
                    <span className="text-[10px] text-gray-500">{r.day.slice(5)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      ))}
    </div>
  )
}

function Bars({ title, rows }) {
  const max = Math.max(1, ...rows.map((r) => r.v))
  return (
    <section className="card">
      <h2 className="mb-3 font-semibold text-brand">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-gray-500">No data for this range.</p> : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.label} className="text-sm">
              <div className="mb-1 flex justify-between"><span>{r.label}</span><span className="font-semibold">{inr(r.v)}</span></div>
              <div className="h-2 rounded bg-gray-100"><div className="h-2 rounded bg-brand" style={{ width: `${(r.v / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
