import { Icon } from '../icons.jsx'
import { useState } from 'react'
import { get, post, put } from '../api.js'
import { useFetch, Loading, ErrorMsg, Modal, Tabs, Stat, fmtDate, inr } from '../ui.jsx'
import { ClaimDetail } from './ClaimDetail.jsx'
import { ProvidersAdmin, Reconciliation, SettleModal } from './AdminInsurance.jsx'

export function Pharmacy() {
  const [tab, setTab] = useState('queue')
  return (
    <div className="space-y-4">
      <Tabs value={tab} onChange={setTab} tabs={[['queue', 'Dispense'], ['stock', 'Inventory'], ['history', 'Dispensed']]} />
      {tab === 'queue' ? <Queue /> : tab === 'stock' ? <Inventory /> : <Dispensed />}
    </div>
  )
}

function Inventory() {
  const { data, error, loading, reload } = useFetch('/pharmacy/medicines')
  const [edit, setEdit] = useState(null)      // {} new | medicine
  const [adjust, setAdjust] = useState(null)
  const [log, setLog] = useState(null)
  const [q, setQ] = useState('')
  const [onlyLow, setOnlyLow] = useState(false)
  if (loading || error) return <Loading error={error} retry={reload} />
  const low = data.filter((m) => m.active && m.low).length
  const shown = data.filter((m) => (!q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase())) && (!onlyLow || (m.active && m.low)))
  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-brand">Medicines ({data.length}){low > 0 && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">{low} low stock</span>}</h2>
        <button className="btn" onClick={() => setEdit({})}>+ Add medicine</button>
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="iq">Search medicines</label><input id="iq" className="input" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />Low stock only</label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Price</th><th className="pr-3">Stock</th><th className="pr-3">Reorder at</th><th /></tr></thead>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id} className={`border-b border-gray-100 ${m.active ? '' : 'text-gray-400'}`}>
                <td className="py-2 pr-3">{m.name}{!m.active && ' (inactive)'}</td>
                <td className="pr-3">{inr(m.price)}/{m.unit}</td>
                <td className="pr-3"><span className={m.active && m.low ? 'font-bold text-red-700' : ''}>{m.stock}</span>{m.active && m.low && <span className="ml-1 text-xs text-red-700">low</span>}</td>
                <td className="pr-3">{m.reorder_level}</td>
                <td className="space-x-2 text-right whitespace-nowrap">
                  <button className="btn-ghost" onClick={() => setAdjust(m)}>Stock</button>
                  <button className="btn-ghost" onClick={() => setLog(m)}>History</button>
                  <button className="btn-ghost" onClick={() => setEdit(m)}>Edit</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <MedForm m={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} />}
      {adjust && <Adjust m={adjust} onClose={() => setAdjust(null)} onDone={() => { setAdjust(null); reload() }} />}
      {log && <Movements m={log} onClose={() => setLog(null)} />}
    </section>
  )
}

function MedForm({ m, onClose, onDone }) {
  const isNew = !m.id
  const [f, setF] = useState({ name: '', unit: 'tablet', price: 0, reorder_level: 10, stock: 0, active: true, ...m })
  const [err, setErr] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async (e) => {
    e.preventDefault(); setErr('')
    const body = { ...f, price: Number(f.price), reorder_level: Number(f.reorder_level), stock: Number(f.stock) }
    try { isNew ? await post('/pharmacy/medicines', body) : await put(`/pharmacy/medicines/${m.id}`, body); onDone() } catch (ex) { setErr(ex.message) }
  }
  return (
    <Modal title={isNew ? 'Add medicine' : `Edit ${m.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <div><label className="label" htmlFor="mn">Name (with strength)</label><input id="mn" required className="input" value={f.name} onChange={set('name')} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="mu">Unit</label><input id="mu" className="input" value={f.unit} onChange={set('unit')} /></div>
          <div><label className="label" htmlFor="mp">Price per unit (₹)</label><input id="mp" type="number" min="0" step="1" required className="input" value={f.price} onChange={set('price')} /></div>
          <div><label className="label" htmlFor="mr">Reorder level</label><input id="mr" type="number" min="0" step="1" className="input" value={f.reorder_level} onChange={set('reorder_level')} /></div>
          {isNew && <div><label className="label" htmlFor="ms">Opening stock</label><input id="ms" type="number" min="0" step="1" className="input" value={f.stock} onChange={set('stock')} /></div>}
        </div>
        {!isNew && <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={f.active} onChange={set('active')} /> Active (can be dispensed)</label>}
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn">Save</button></div>
      </form>
    </Modal>
  )
}

function Adjust({ m, onClose, onDone }) {
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault(); setErr('')
    try { await post(`/pharmacy/medicines/${m.id}/stock`, { delta: Number(delta), reason }); onDone() } catch (ex) { setErr(ex.message) }
  }
  return (
    <Modal title={`Adjust stock — ${m.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <p className="text-sm text-gray-600">Current stock: <strong>{m.stock}</strong>. Use a positive number to receive stock, negative to write off.</p>
        <div><label className="label" htmlFor="sd">Change</label><input id="sd" type="number" step="1" required className="input" value={delta} onChange={(e) => setDelta(e.target.value)} /></div>
        <div><label className="label" htmlFor="sr">Reason</label><input id="sr" required maxLength={200} className="input" placeholder="Supplier delivery, expired, damaged…" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn">Apply</button></div>
      </form>
    </Modal>
  )
}

function Movements({ m, onClose }) {
  const { data, error, loading } = useFetch(`/pharmacy/medicines/${m.id}/movements`)
  return (
    <Modal title={`Stock history — ${m.name}`} onClose={onClose}>
      {loading || error ? <Loading error={error} /> : data.length === 0 ? <p className="text-sm text-gray-500">No movements yet.</p> : (
        <ul className="text-sm">{data.map((x, i) => <li key={i} className="flex justify-between border-b border-gray-100 py-1.5"><span>{x.at} · {x.reason}{x.by ? ` · ${x.by}` : ''}</span><strong className={x.delta < 0 ? 'text-red-700' : 'text-green-700'}>{x.delta > 0 ? '+' : ''}{x.delta}</strong></li>)}</ul>
      )}
    </Modal>
  )
}

function Queue() {
  const [q, setQ] = useState('')
  const { data, error, loading, reload } = useFetch(`/pharmacy/queue${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
  const [target, setTarget] = useState(null)
  const [skip, setSkip] = useState(null)
  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-semibold text-brand">Prescriptions to dispense{data ? ` (${data.length})` : ''}</h2>
        <div><label className="label" htmlFor="pq">Search patient, doctor or medicine</label><input id="pq" className="input" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Nothing waiting. Finalized prescriptions appear here.</p> : (
        <ul>
          {data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
              <div><p className="font-semibold">{c.patient_name} <span className="font-normal text-gray-500">· {c.doctor_name} · {fmtDate(c.date)} · {c.code}</span>
                <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${c.age_hours >= 24 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'}`}>{c.age_hours < 1 ? 'new' : c.age_hours < 48 ? `${c.age_hours} h` : `${Math.floor(c.age_hours / 24)} d`}</span></p>
                <p className="text-sm text-gray-600">{c.items.map((i) => `${i.medicine}${i.dosage ? ' ' + i.dosage : ''}`).join('; ')}</p>
                {c.allergy_alerts?.length > 0 && <p className="mt-1 rounded bg-red-50 px-2 py-1 text-sm font-semibold text-red-800" role="alert">Allergy check: {c.allergy_alerts.map((a) => `${a.medicine} (patient lists “${a.allergy}”)`).join(', ')}</p>}</div>
              <div className="flex flex-wrap gap-2"><button className="btn-ghost" onClick={() => setSkip(c)}>Not filling</button><button className="btn" onClick={() => setTarget(c)}>Dispense</button></div>
            </li>
          ))}
        </ul>
      )}
      {target && <Dispense c={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); reload() }} />}
      {skip && <Dismiss c={skip} onClose={() => setSkip(null)} onDone={() => { setSkip(null); reload() }} />}
    </section>
  )
}

function Dismiss({ c, onClose, onDone }) {
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault(); setErr('')
    try { await post(`/pharmacy/queue/${c.id}/dismiss`, { reason }); onDone() } catch (ex) { setErr(ex.message) }
  }
  return (
    <Modal title={`Not filling — ${c.patient_name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <p className="text-sm text-gray-600">The prescription leaves this list. The reason is recorded and nothing is deleted.</p>
        <div><label className="label" htmlFor="dr">Reason</label><input id="dr" required minLength={3} maxLength={200} className="input" placeholder="Patient buying elsewhere, medicine unavailable…" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn">Remove from list</button></div>
      </form>
    </Modal>
  )
}

function Dispensed() {
  const [q, setQ] = useState('')
  const { data, error, loading, reload } = useFetch(`/pharmacy/dispensed${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
  return (
    <section className="card">
      <div className="mb-3"><label className="label" htmlFor="dq">Search patient or invoice number</label><input id="dq" className="input max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Nothing dispensed yet.</p> : (
        <ul>{data.map((d) => (
          <li key={d.id} className="border-b border-gray-100 py-3 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">{d.patient_name} <span className="font-normal text-gray-500">· {d.at} · {d.invoice_number}</span></p>
              <span><strong>{inr(d.total ?? 0)}</strong> <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold capitalize">{d.invoice_status}</span></span>
            </div>
            <p className="text-sm text-gray-600">{d.items.map((i) => `${i.name} × ${i.quantity}`).join('; ')} · prescribed by {d.doctor_name}{d.dispensed_by ? ` · dispensed by ${d.dispensed_by}` : ''}</p>
          </li>))}</ul>
      )}
    </section>
  )
}

export function PharmacySummary() {
  const { data } = useFetch('/pharmacy/summary')
  if (!data) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Prescriptions waiting" value={data.waiting} />
      <Stat label="Low stock" value={data.low_stock} hint={data.out_of_stock ? `${data.out_of_stock} out of stock` : undefined} />
      <Stat label="Dispensed today" value={data.dispensed_today} hint={inr(data.sales_today)} />
      <Stat label="Sales, last 7 days" value={inr(data.sales_7d)} />
    </div>
  )
}

function Dispense({ c, onClose, onDone }) {
  const meds = useFetch('/pharmacy/medicines')
  const [lines, setLines] = useState([{ medicineId: '', quantity: 1 }])
  const [prefilled, setPrefilled] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const active = (meds.data ?? []).filter((m) => m.active)
  // Suggest an inventory item for each prescribed medicine (name match only; the pharmacist confirms or changes it).
  const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const matches = (rx, m) => { const a = norm(rx), b = norm(m); return a && b && (b.includes(a) || a.includes(b) || b.split(' ')[0] === a.split(' ')[0]) }
  if (meds.data && !prefilled) {
    setPrefilled(true)
    const picked = []
    for (const it of c.items) { const m = active.find((x) => !picked.includes(x.id) && matches(it.medicine, x.name)); if (m) picked.push(m.id) }
    if (picked.length) setLines(picked.map((id) => ({ medicineId: String(id), quantity: 1 })))
  }
  const notPrescribed = (id) => id && !c.items.some((it) => matches(it.medicine, active.find((m) => String(m.id) === String(id))?.name ?? ''))
  const lowFor = (l) => { const m = active.find((x) => String(x.id) === String(l.medicineId)); return m && Number(l.quantity) > m.stock ? m : null }
  const total = lines.reduce((s, l) => s + (active.find((m) => String(m.id) === String(l.medicineId))?.price ?? 0) * (Number(l.quantity) || 0), 0)
  const upd = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const valid = lines.length > 0 && lines.every((l) => l.medicineId && Number(l.quantity) > 0)
  const save = async () => {
    setErr(''); setBusy(true)
    try { await post(`/pharmacy/dispense/${c.id}`, { lines: lines.map((l) => ({ medicineId: Number(l.medicineId), quantity: Number(l.quantity) })) }); onDone() }
    catch (e) { setErr(e.message); meds.reload() } finally { setBusy(false) }
  }
  return (
    <Modal title={`Dispense — ${c.patient_name}`} onClose={onClose}>
      {c.allergy_alerts?.length > 0 && <p className="mb-2 rounded bg-red-50 p-2 text-sm font-semibold text-red-800" role="alert">Allergy check: {c.allergy_alerts.map((a) => `${a.medicine} (patient lists “${a.allergy}”)`).join(', ')}. Confirm with the doctor before dispensing.</p>}
      {c.allergies && !c.allergy_alerts?.length && <p className="mb-2 text-xs text-gray-500">Patient-reported allergies: {c.allergies}</p>}
      <p className="mb-2 text-sm text-gray-600">Prescribed: {c.items.map((i) => `${i.medicine}${i.dosage ? ' ' + i.dosage : ''}${i.frequency ? ', ' + i.frequency : ''}${i.duration ? ', ' + i.duration : ''}`).join(' · ')}</p>
      {meds.loading ? <Loading /> : (
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="space-y-1">
            <div className="flex flex-wrap gap-2">
              <select aria-label={`Medicine ${i + 1}`} className="input" value={l.medicineId} onChange={(e) => upd(i, 'medicineId', e.target.value)}>
                <option value="">Select medicine…</option>
                {active.map((m) => <option key={m.id} value={m.id} disabled={lines.some((x, j) => j !== i && String(x.medicineId) === String(m.id))}>{m.name} (stock {m.stock}, {inr(m.price)})</option>)}
              </select>
              <input aria-label="Quantity" type="number" min="1" step="1" className="input w-24" value={l.quantity} onChange={(e) => upd(i, 'quantity', e.target.value)} />
              {lines.length > 1 && <button className="btn-danger" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line"><Icon name="close" /></button>}
            </div>
            {notPrescribed(l.medicineId) && <p className="-mt-1 text-xs text-amber-800">Not on this prescription. Check with the doctor before substituting.</p>}
            {lowFor(l) && <p className="-mt-1 text-xs text-red-700">Only {lowFor(l).stock} in stock.</p>}
            </div>
          ))}
          <button className="btn-ghost" onClick={() => setLines([...lines, { medicineId: '', quantity: 1 }])}>+ Add line</button>
        </div>
      )}
      <p className="mt-3 text-right font-semibold">Total {inr(total)}</p>
      <div className="mt-2"><ErrorMsg>{err}</ErrorMsg></div>
      <div className="mt-3 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>Close</button>
        <button className="btn" disabled={!valid || busy} onClick={save}>{busy ? 'Dispensing…' : 'Dispense & create invoice'}</button>
      </div>
    </Modal>
  )
}

export function ClaimsAdmin() {
  const [part, setPart] = useState('claims')
  return (
    <div className="space-y-4">
      <Tabs value={part} onChange={setPart} tabs={[['claims', 'Claims'], ['insurers', 'Insurers'], ['recon', 'Reconciliation']]} />
      {part === 'claims' && <ClaimList />}
      {part === 'insurers' && <ProvidersAdmin />}
      {part === 'recon' && <Reconciliation />}
    </div>
  )
}

function ClaimList() {
  const [status, setStatus] = useState('submitted')
  const [open, setOpen] = useState(null)
  const [settle, setSettle] = useState(null)
  const { data, error, loading, reload } = useFetch(`/insurance/claims${status ? `?status=${status}` : ''}`)
  const [target, setTarget] = useState(null)
  return (
    <section className="card">
      <div className="mb-4"><label className="label" htmlFor="cs">Show</label>
        <select id="cs" className="input max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="submitted">Awaiting decision</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option>
        </select></div>
      {loading || error ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No claims here.</p> : (
        <ul>
          {data.map((c) => (
            <li key={c.id} className="border-b border-gray-100 py-3 last:border-0">
              <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold">{c.patient_name} <span className="font-normal text-gray-500">· {c.invoice_number} · invoice {inr(c.invoice_total)}</span></p>
                <p className="text-sm text-gray-600">{c.provider} · policy {c.policy_number}{c.member_id ? ` · member ${c.member_id}` : ''} · claimed {inr(c.claimed_amount)}{c.status === 'approved' ? ` · approved ${inr(c.approved_amount)}` : ''}{c.note ? ` · “${c.note}”` : ''}</p></div>
              <div className="flex flex-wrap items-center gap-2">
                {c.documents > 0 && <span className="text-xs text-gray-500">{c.documents} doc{c.documents === 1 ? '' : 's'}</span>}
                <button className="btn-ghost" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide' : 'Details'}</button>
                {c.status === 'approved' && c.settled_amount < c.approved_amount && <button className="btn-ghost" onClick={() => setSettle(c)}>Record insurer payment</button>}
                {c.status === 'submitted' ? <button className="btn" onClick={() => setTarget(c)}>Review</button> : <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold capitalize">{c.outcome === 'partially_approved' ? 'partly approved' : c.status}</span>}
              </div></div>
              {open === c.id && <ClaimDetail claim={c} />}
            </li>
          ))}
        </ul>
      )}
      {target && <Decide c={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); reload() }} />}
      {settle && <SettleModal c={settle} onClose={() => setSettle(null)} onDone={() => { setSettle(null); reload() }} />}
    </section>
  )
}

function Decide({ c, onClose, onDone }) {
  const [amount, setAmount] = useState(c.claimed_amount)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const decide = async (decision) => {
    setErr('')
    try { await post(`/insurance/claims/${c.id}/decide`, { decision, approvedAmount: Number(amount), note }); onDone() } catch (e) { setErr(e.message) }
  }
  return (
    <Modal title={`Claim ${c.invoice_number} — ${c.patient_name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-gray-600">{c.provider} · policy {c.policy_number}. Invoice {inr(c.invoice_total)}, claimed {inr(c.claimed_amount)}.</p>
      <div className="space-y-3">
        <div><label className="label" htmlFor="ca2">Approved amount (₹)</label><input id="ca2" type="number" min="1" max={c.claimed_amount} step="1" className="input max-w-xs" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div><label className="label" htmlFor="cn2">Note to patient (optional)</label><input id="cn2" maxLength={500} className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn-danger" onClick={() => decide('reject')}>Reject</button>
          <button className="btn" onClick={() => decide('approve')}>Approve</button>
        </div>
      </div>
    </Modal>
  )
}
