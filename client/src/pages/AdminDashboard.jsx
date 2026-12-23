import { useState } from 'react'
import { del, patch, post, put } from '../api.js'
import { useFetch, Loading, ErrorMsg, StatusBadge, Stat, Modal, SlotPicker, Tabs, fmtDate, fmtTime, inr, todayISO } from '../ui.jsx'
import { BillingAdmin, LabQueue, Reports } from './AdminPhase2.jsx'
import { Transactions } from './PatientTabs.jsx'
import { SystemStatus } from './AdminSystem.jsx'
import { MessagesAdmin } from './AdminMessages.jsx'
import { Pharmacy, ClaimsAdmin } from './AdminPhase3.jsx'
import { StaffAdmin, AuditLog } from './AdminPhase4.jsx'
import { RequestsAdmin } from './AdminRequests.jsx'
import { RegisterPatient, PatientSummary } from './HealthProfile.jsx'
import { ChangePassword, NotificationPrefs } from './InsuranceProfile.jsx'

const TABS = [['overview', 'Overview'], ['appointments', 'Appointments'], ['billing', 'Billing'], ['payments', 'Online payments'], ['claims', 'Insurance claims'], ['pharmacy', 'Pharmacy'], ['lab', 'Lab'], ['reports', 'Reports'], ['doctors', 'Doctors'], ['departments', 'Departments'], ['patients', 'Patients'], ['requests', 'Requests'], ['staff', 'Staff'], ['audit', 'Audit log'], ['messages', 'Messages'], ['system', 'System'], ['account', 'Account']]
// Which tab each waiting-count belongs to, so the tab label can show it.
const BADGE = { appointments: 'appointments_pending', claims: 'claims_waiting', pharmacy: 'prescriptions_waiting', lab: 'lab_waiting', requests: 'requests' }

export default function AdminDashboard() {
  const [tab, setTab] = useState('overview')
  const att = useFetch('/admin/attention')
  const tabs = TABS.map(([k, l]) => [k, BADGE[k] && att.data?.[BADGE[k]] ? `${l} (${att.data[BADGE[k]]})` : l])
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold text-brand-dark">Admin dashboard</h1>
      <Tabs value={tab} onChange={setTab} tabs={tabs} label="Admin sections" />
      {tab === 'billing' && <BillingAdmin />}
      {tab === 'payments' && <Transactions admin />}
      {tab === 'messages' && <MessagesAdmin />}
      {tab === 'system' && <SystemStatus />}
      {tab === 'claims' && <ClaimsAdmin />}
      {tab === 'pharmacy' && <Pharmacy />}
      {tab === 'lab' && <LabQueue />}
      {tab === 'reports' && <Reports />}
      {tab === 'overview' && <Overview go={setTab} att={att.data} />}
      {tab === 'requests' && <RequestsAdmin onChange={att.reload} />}
      {tab === 'account' && <><NotificationPrefs /><ChangePassword /></>}
      {tab === 'appointments' && <Appointments />}
      {tab === 'doctors' && <Doctors />}
      {tab === 'departments' && <Departments />}
      {tab === 'patients' && <Patients />}
      {tab === 'staff' && <StaffAdmin />}
      {tab === 'audit' && <AuditLog />}
    </div>
  )
}

function Overview({ go, att }) {
  const { data: s, error, loading, reload } = useFetch('/admin/stats')
  if (loading || error) return <Loading error={error} retry={reload} />
  const max = Math.max(1, ...s.by_department.map((d) => d.count))
  const tmax = Math.max(1, ...s.trend.map((d) => d.count))
  const items = att ? [
    ['requests', att.requests, 'patient requests to answer'],
    ['appointments', att.appointments_pending, 'appointments awaiting confirmation'],
    ['claims', att.claims_waiting, 'insurance claims awaiting a decision'],
    ['lab', att.lab_waiting, `lab requests waiting${att.lab_overdue ? ` (${att.lab_overdue} overdue)` : ''}`],
    ['pharmacy', att.prescriptions_waiting, 'prescriptions to dispense'],
    ['pharmacy', att.low_stock, 'medicines at or below reorder level'],
    ['billing', att.unpaid_invoices, `unpaid invoices (${inr(att.unpaid_amount)} due from patients)`],
  ].filter(([, n]) => n > 0) : []
  return (
    <div className="space-y-6">
      <section className="card" aria-label="Needs attention">
        <h2 className="mb-2 font-semibold text-brand">Needs attention</h2>
        {!att ? <p className="text-sm text-gray-500">Loading…</p> : items.length === 0 ? <p className="text-sm text-green-700">Nothing is waiting. 🎉</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">{items.map(([tab, n, text]) => (
            <li key={text}><button className="flex w-full items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:bg-gray-50" onClick={() => go(tab)}>
              <span className="min-w-8 rounded-full bg-brand-soft px-2 py-0.5 text-center font-bold text-brand-dark">{n}</span><span>{text}</span></button></li>))}</ul>
        )}
      </section>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Registered patients" value={s.patients} />
        <Stat label="Active doctors" value={s.doctors} />
        <Stat label="Today's appointments" value={s.today} hint={`${s.completed_today} completed`} />
        <Stat label="Pending confirmation" value={s.pending} />
        <Stat label="Revenue this month" value={inr(s.month_revenue)} hint="From completed visits" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="mb-3 font-semibold text-brand">Patients by department</h2>
          <ul className="space-y-2">
            {s.by_department.map((d) => (
              <li key={d.name} className="text-sm">
                <div className="mb-1 flex justify-between"><span>{d.name}</span><span className="font-semibold">{d.count}</span></div>
                <div className="h-2 rounded bg-gray-100"><div className="h-2 rounded bg-brand" style={{ width: `${(d.count / max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <h2 className="mb-3 font-semibold text-brand">Appointments, last 7 days</h2>
          {s.trend.length === 0 ? <p className="text-sm text-gray-500">No appointments in the last 7 days.</p> : (
            <div className="flex h-40 items-end gap-2">
              {s.trend.map((d) => (
                <div key={d.date} className="flex flex-1 flex-col items-center justify-end gap-1">
                  <span className="text-xs font-semibold">{d.count}</span>
                  <div className="w-full rounded-t bg-brand" style={{ height: `${(d.count / tmax) * 100}%`, minHeight: 4 }} />
                  <span className="text-[10px] text-gray-500">{d.date.slice(5)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

// Visits are completed by the doctor finalizing the consultation.
const NEXT = { pending: [['confirmed', 'Confirm']], confirmed: [['checked-in', 'Check in']], 'checked-in': [] }

function Appointments() {
  const [date, setDate] = useState('')
  const [status, setStatus] = useState('')
  const qs = new URLSearchParams({ ...(date && { date }), ...(status && { status }) }).toString()
  const { data, error, loading, reload } = useFetch(`/admin/appointments${qs ? '?' + qs : ''}`)
  const [msg, setMsg] = useState('')
  const [walkin, setWalkin] = useState(false)

  const act = async (a, s) => { setMsg(''); try { await patch(`/appointments/${a.id}/status`, { status: s }); reload() } catch (e) { setMsg(e.message) } }
  const cancel = async (a) => {
    if (!window.confirm(`Cancel ${a.patient_name}'s appointment?`)) return
    setMsg(''); try { await patch(`/appointments/${a.id}/cancel`); reload() } catch (e) { setMsg(e.message) }
  }
  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="fd">Date</label><input id="fd" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div><label className="label" htmlFor="fs">Status</label>
          <select id="fs" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>{['pending', 'confirmed', 'checked-in', 'completed', 'cancelled'].map((s) => <option key={s}>{s}</option>)}
          </select></div>
        <button className="btn-ghost" onClick={() => { setDate(''); setStatus('') }}>Clear</button>
        <button className="btn ml-auto" onClick={() => setWalkin(true)}>+ Walk-in booking</button>
      </div>
      <ErrorMsg>{msg}</ErrorMsg>
      {loading || error ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No appointments match.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">When</th><th className="pr-3">Patient</th><th className="pr-3">Doctor</th><th className="pr-3">Status</th><th /></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id} className="border-b border-gray-100 align-middle">
                  <td className="py-2 pr-3">{fmtDate(a.date)}<br /><span className="text-gray-500">{fmtTime(a.start_time)} · {a.code}</span></td>
                  <td className="pr-3">{a.patient_name}</td>
                  <td className="pr-3">{a.doctor_name}<br /><span className="text-gray-500">{a.department}</span></td>
                  <td className="pr-3"><StatusBadge status={a.status} /></td>
                  <td className="space-x-2 text-right whitespace-nowrap">
                    {(NEXT[a.status] ?? []).map(([s, l]) => <button key={s} className="btn-ghost" onClick={() => act(a, s)}>{l}</button>)}
                    {['pending', 'confirmed'].includes(a.status) && <button className="btn-danger" onClick={() => cancel(a)}>Cancel</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {walkin && <Walkin onClose={() => setWalkin(false)} onDone={() => { setWalkin(false); reload() }} />}
    </section>
  )
}

function Walkin({ onClose, onDone }) {
  const patients = useFetch('/admin/patients')
  const docs = useFetch('/doctors')
  const [f, setF] = useState({ patientId: '', doctorId: '', date: todayISO(), time: '', reason: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(''); setBusy(true)
    try { await post('/appointments', { ...f, patientId: Number(f.patientId), doctorId: Number(f.doctorId) }); onDone() }
    catch (e) { setErr(e.message); if (e.status === 409) setF((x) => ({ ...x, time: '' })) } finally { setBusy(false) }
  }
  return (
    <Modal title="Walk-in / reception booking" onClose={onClose}>
      <div className="space-y-3">
        <div><label className="label" htmlFor="wp">Patient</label>
          <select id="wp" className="input" value={f.patientId} onChange={(e) => setF({ ...f, patientId: e.target.value })}>
            <option value="">Select patient…</option>{patients.data?.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.email})</option>)}
          </select></div>
        <div><label className="label" htmlFor="wd">Doctor</label>
          <select id="wd" className="input" value={f.doctorId} onChange={(e) => setF({ ...f, doctorId: e.target.value, time: '' })}>
            <option value="">Select doctor…</option>{docs.data?.map((d) => <option key={d.id} value={d.id}>{d.name} — {d.department}</option>)}
          </select></div>
        {f.doctorId && <SlotPicker doctorId={f.doctorId} date={f.date} time={f.time} onChange={(s) => setF({ ...f, ...s })} />}
        <div><label className="label" htmlFor="wr">Reason</label><input id="wr" className="input" maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn" disabled={!f.patientId || !f.doctorId || !f.time || busy} onClick={save}>{busy ? 'Booking…' : 'Book (confirmed)'}</button>
        </div>
      </div>
    </Modal>
  )
}

function Doctors() {
  const { data, error, loading, reload } = useFetch('/admin/doctors')
  const deps = useFetch('/departments')
  const [edit, setEdit] = useState(null)   // null | {} (new) | doctor
  if (loading || error) return <Loading error={error} retry={reload} />
  return (
    <section className="card">
      <div className="mb-4 flex justify-between"><h2 className="font-semibold text-brand">Doctors ({data.length})</h2><button className="btn" onClick={() => setEdit({})}>+ Add doctor</button></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Department</th><th className="pr-3">Fee</th><th className="pr-3">Status</th><th /></tr></thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.id} className="border-b border-gray-100">
                <td className="py-2 pr-3">{d.name}<br /><span className="text-gray-500">{d.email}</span></td>
                <td className="pr-3">{d.department}<br /><span className="text-gray-500">{d.speciality}</span></td>
                <td className="pr-3">{inr(d.fee)}</td>
                <td className="pr-3">{d.active ? 'Active' : <span className="text-gray-400">Inactive</span>}</td>
                <td className="text-right"><button className="btn-ghost" onClick={() => setEdit(d)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <DoctorForm d={edit} deps={deps.data ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} />}
    </section>
  )
}

function DoctorForm({ d, deps, onClose, onDone }) {
  const isNew = !d.id
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', department_id: '', speciality: '', bio: '', fee: 500, experience_years: 0, active: true, video_enabled: false, ...d })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { isNew ? await post('/admin/doctors', f) : await put(`/admin/doctors/${d.id}`, f); onDone() }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={isNew ? 'Add doctor' : `Edit ${d.name}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <div><label className="label" htmlFor="dn">Name</label><input id="dn" required className="input" value={f.name} onChange={set('name')} /></div>
        {isNew && <>
          <div><label className="label" htmlFor="de">Login email</label><input id="de" type="email" required className="input" value={f.email} onChange={set('email')} /></div>
          <div><label className="label" htmlFor="dp">Initial password</label><input id="dp" type="password" required minLength={8} autoComplete="new-password" className="input" value={f.password} onChange={set('password')} /></div>
        </>}
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="dd">Department</label>
            <select id="dd" required className="input" value={f.department_id} onChange={set('department_id')}><option value="">Select…</option>{deps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div><label className="label" htmlFor="ds">Speciality</label><input id="ds" className="input" value={f.speciality} onChange={set('speciality')} /></div>
          <div><label className="label" htmlFor="df">Fee (₹)</label><input id="df" type="number" min="0" required className="input" value={f.fee} onChange={set('fee')} /></div>
          <div><label className="label" htmlFor="dx">Experience (yrs)</label><input id="dx" type="number" min="0" className="input" value={f.experience_years} onChange={set('experience_years')} /></div>
        </div>
        <div><label className="label" htmlFor="db">Bio</label><textarea id="db" rows={2} className="input" value={f.bio} onChange={set('bio')} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.video_enabled} onChange={set('video_enabled')} /> Offers video consultations</label>
        {!isNew && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={set('active')} /> Active (bookable)</label>}
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Close</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Modal>
  )
}

function Departments() {
  const { data, error, loading, reload } = useFetch('/departments')
  const [f, setF] = useState({ name: '', description: '' })
  const [editing, setEditing] = useState(null)
  const [msg, setMsg] = useState('')
  const run = async (fn) => { setMsg(''); try { await fn(); reload() } catch (e) { setMsg(e.message) } }
  if (loading || error) return <Loading error={error} retry={reload} />
  return (
    <section className="card">
      <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await post('/admin/departments', f); setF({ name: '', description: '' }) }) }}>
        <div><label className="label" htmlFor="nn">New department</label><input id="nn" required className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="min-w-48 flex-1"><label className="label" htmlFor="nd">Description</label><input id="nd" className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <button className="btn">Add</button>
      </form>
      <ErrorMsg>{msg}</ErrorMsg>
      <ul>
        {data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-2">
            {editing?.id === d.id ? (
              <div className="flex flex-1 flex-wrap gap-2">
                <input aria-label="Name" className="input w-48" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <input aria-label="Description" className="input min-w-48 flex-1" value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
                <button className="btn" onClick={() => run(async () => { await put(`/admin/departments/${d.id}`, editing); setEditing(null) })}>Save</button>
                <button className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            ) : (
              <>
                <div><p className="font-medium">{d.name}</p><p className="text-sm text-gray-500">{d.description}</p></div>
                <div className="space-x-2">
                  <button className="btn-ghost" onClick={() => setEditing(d)}>Edit</button>
                  <button className="btn-danger" onClick={() => window.confirm(`Delete ${d.name}?`) && run(() => del(`/admin/departments/${d.id}`))}>Delete</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Patients() {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const { data, error, loading, reload } = useFetch(`/admin/patients?q=${encodeURIComponent(q)}${status ? `&status=${status}` : ''}`)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(false)
  const [view, setView] = useState(null)
  const toggle = async (p) => {
    if (p.active && !window.confirm(`Block ${p.name} from signing in? Their records are kept.`)) return
    setErr('')
    try { await patch(`/admin/patients/${p.id}`, { active: !p.active }); reload() } catch (e) { setErr(e.message) }
  }
  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <button className="btn order-last ml-auto" onClick={() => setAdding(true)}>+ Register patient</button>
        <div className="max-w-sm flex-1"><label className="label" htmlFor="pq">Search patients</label><input id="pq" className="input" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div><label className="label" htmlFor="pst">Accounts</label>
          <select id="pst" className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="active">Active</option><option value="inactive">Blocked / closed</option></select></div>
      </div>
      <ErrorMsg>{err}</ErrorMsg>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No patients found.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Email</th><th className="pr-3">Phone</th><th className="pr-3">Joined</th><th className="pr-3">Visits</th><th className="pr-3">Unpaid</th><th /></tr></thead>
            <tbody>{data.map((p) => (
              <tr key={p.id} className={`border-b border-gray-100 ${p.active ? '' : 'text-gray-400'}`}>
                <td className="py-2 pr-3">{p.name}{!p.active && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">Blocked</span>}</td>
                <td className="pr-3">{p.email}</td><td className="pr-3">{p.phone ?? '—'}</td><td className="pr-3">{p.joined}</td>
                <td className="pr-3">{p.visits}{p.last_visit ? <span className="text-xs text-gray-500"> · last {p.last_visit}</span> : ''}</td>
                <td className="pr-3">{p.unpaid ? inr(p.unpaid) : '—'}</td>
                <td className="space-x-2 text-right"><button className="btn-ghost" onClick={() => setView(p.id)}>Details</button><button className={p.active ? 'btn-danger' : 'btn-ghost'} onClick={() => toggle(p)}>{p.active ? 'Block sign-in' : 'Reactivate'}</button></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {adding && <RegisterPatient onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload() }} />}
      {view && <PatientSummary id={view} onClose={() => setView(null)} />}
    </section>
  )
}
