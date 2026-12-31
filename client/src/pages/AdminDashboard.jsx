import { useState } from 'react'
import { del, patch, post, put } from '../api.js'
import { useFetch, Loading, ErrorMsg, StatusBadge, Modal, SlotPicker, fmtDate, fmtTime, inr, todayISO } from '../ui.jsx'
import { BillingAdmin, LabQueue, Reports } from './AdminPhase2.jsx'
import { Transactions } from './PatientTabs.jsx'
import { SystemStatus } from './AdminSystem.jsx'
import { MessagesAdmin } from './AdminMessages.jsx'
import { Pharmacy, ClaimsAdmin } from './AdminPhase3.jsx'
import { StaffAdmin, AuditLog } from './AdminPhase4.jsx'
import { RequestsAdmin } from './AdminRequests.jsx'
import { Shell, useTab } from '../Shell.jsx'
import { AdminOverview } from './AdminOverview.jsx'
import { RegisterPatient, PatientSummary } from './HealthProfile.jsx'
import { ChangePassword, NotificationPrefs } from './InsuranceProfile.jsx'

// Sidebar: heading, then [key, label, icon, waiting-count field].
const NAV = [
  ['Main menu', [['overview', 'Dashboard', 'grid'], ['appointments', 'Appointments', 'calendar', 'appointments_pending'], ['requests', 'Requests', 'inbox', 'requests']]],
  ['Clinic', [['doctors', 'Doctors', 'steth', 'doctors_waiting'], ['patients', 'Patients', 'users'], ['departments', 'Departments', 'building'], ['lab', 'Lab', 'flask', 'lab_waiting'], ['pharmacy', 'Pharmacy', 'pill', 'prescriptions_waiting']]],
  ['Finance', [['billing', 'Billing', 'money'], ['payments', 'Online payments', 'money'], ['claims', 'Insurance claims', 'shield', 'claims_waiting'], ['reports', 'Reports', 'chart']]],
  ['Administration', [['staff', 'Staff', 'user'], ['messages', 'Messages', 'message'], ['audit', 'Audit log', 'list'], ['system', 'System', 'gear'], ['account', 'Account', 'user']]],
]
const KEYS = NAV.flatMap(([, items]) => items.map(([k]) => k))

export default function AdminDashboard() {
  const [tab, setTab] = useTab(KEYS)
  const att = useFetch('/admin/attention')
  const [search, setSearch] = useState('')
  const [walkin, setWalkin] = useState(false)
  const [register, setRegister] = useState(false)
  const [version, setVersion] = useState(0) // remounts the open section after something is created from the header
  const created = () => { setWalkin(false); setRegister(false); setVersion(version + 1); att.reload() }
  const groups = NAV.map(([h, items]) => [h, items.map(([k, l, icon, field]) => [k, l, icon, field ? att.data?.[field] : 0])])
  const title = tab === 'overview' ? 'Admin dashboard' : NAV.flatMap(([, i]) => i).find(([k]) => k === tab)[1]
  return (
    <Shell groups={groups} tab={tab} onTab={(k) => { setSearch(''); setTab(k) }} title={title}
      onSearch={(q) => { setSearch(q); setVersion(version + 1); setTab('patients') }}
      actions={<><button className="btn" onClick={() => setWalkin(true)}>+ New appointment</button><button className="btn-ghost" onClick={() => setRegister(true)}>Register patient</button></>}>
      <div key={version} className="space-y-5">
        {tab === 'overview' && <AdminOverview go={setTab} att={att.data} />}
        {tab === 'billing' && <BillingAdmin />}
        {tab === 'payments' && <Transactions admin />}
        {tab === 'messages' && <MessagesAdmin />}
        {tab === 'system' && <SystemStatus />}
        {tab === 'claims' && <ClaimsAdmin />}
        {tab === 'pharmacy' && <Pharmacy />}
        {tab === 'lab' && <LabQueue />}
        {tab === 'reports' && <Reports />}
        {tab === 'requests' && <RequestsAdmin onChange={att.reload} />}
        {tab === 'account' && <><NotificationPrefs /><ChangePassword /></>}
        {tab === 'appointments' && <Appointments />}
        {tab === 'doctors' && <Doctors onChange={att.reload} />}
        {tab === 'departments' && <Departments />}
        {tab === 'patients' && <Patients initial={search} />}
        {tab === 'staff' && <StaffAdmin />}
        {tab === 'audit' && <AuditLog />}
      </div>
      {walkin && <Walkin onClose={() => setWalkin(false)} onDone={created} />}
      {register && <RegisterPatient onClose={() => setRegister(false)} onDone={created} />}
    </Shell>
  )
}

// Only the doctor confirms an appointment; here a pending one is just shown as waiting.
const NEXT = { confirmed: [['checked-in', 'Check in']] }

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
                    {a.status === 'pending' && <span className="text-gray-500">Waiting for doctor</span>}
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

export function Walkin({ onClose, onDone, patientsUrl = '/admin/patients' }) {
  const patients = useFetch(patientsUrl)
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
          <button className="btn" disabled={!f.patientId || !f.doctorId || !f.time || busy} onClick={save}>{busy ? 'Booking…' : 'Book'}</button>
        </div>
      </div>
    </Modal>
  )
}

function Doctors({ onChange }) {
  const { data, error, loading, reload } = useFetch('/admin/doctors')
  const deps = useFetch('/departments')
  const [edit, setEdit] = useState(null)   // null | {} (new) | doctor
  if (loading || error) return <Loading error={error} retry={reload} />
  const waiting = data.filter((d) => d.approval === 'pending')
  return (
    <>
    {waiting.length > 0 && <Applications list={waiting} onDone={() => { reload(); onChange?.() }} />}
    <section className="card">
      <div className="mb-4 flex flex-wrap justify-between gap-2"><h2 className="font-semibold text-brand">Doctors ({data.length})</h2><button className="btn" onClick={() => setEdit({})}>+ Add doctor</button></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Department</th><th className="pr-3">Fee</th><th className="pr-3">Status</th><th /></tr></thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.id} className="border-b border-gray-100">
                <td className="py-2 pr-3">{d.name}<br /><span className="text-gray-500">{d.email}</span></td>
                <td className="pr-3">{d.department}<br /><span className="text-gray-500">{d.speciality}</span></td>
                <td className="pr-3">{inr(d.fee)}</td>
                <td className="pr-3">{d.approval === 'pending' ? <span className="text-amber-700">Waiting for approval</span> : d.approval === 'rejected' ? <span className="text-red-700">Rejected</span> : d.active ? 'Active' : <span className="text-gray-400">Inactive</span>}</td>
                <td className="text-right"><button className="btn-ghost" onClick={() => setEdit(d)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <DoctorForm d={edit} deps={deps.data ?? []} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload() }} />}
    </section>
    </>
  )
}

// Doctors who signed up themselves. Nothing is checked automatically: verify the registration before approving.
function Applications({ list, onDone }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const review = async (d, decision) => {
    let note = ''
    if (decision === 'reject') {
      note = window.prompt(`Why is ${d.name}'s application not approved? They will see this.`)?.trim()
      if (!note) return
    } else if (!window.confirm(`Publish ${d.name}? Only approve after checking registration ${d.registration_number} with ${d.registration_council}.`)) return
    setErr(''); setBusy(true)
    try { await post(`/admin/doctors/${d.id}/review`, { decision, note }); onDone() }
    catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <h2 className="font-semibold text-brand">Applications waiting ({list.length})</h2>
      <p className="mb-2 text-sm text-gray-600">Check each registration number with the medical council before approving.</p>
      <ErrorMsg>{err}</ErrorMsg>
      <ul>{list.map((d) => (
        <li key={d.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{d.name}</p>
            <p className="text-gray-600">{d.email} · {d.phone}</p>
            <p className="text-gray-600">{d.speciality} · {d.department} · {d.qualification} · {d.experience_years} yrs · {inr(d.fee)}</p>
            <p>Registration <strong>{d.registration_number}</strong>, {d.registration_council}</p>
            {d.bio && <p className="text-gray-500">{d.bio}</p>}
          </div>
          <div className="flex gap-2">
            <button className="btn" disabled={busy} onClick={() => review(d, 'approve')}>Approve</button>
            <button className="btn-danger" disabled={busy} onClick={() => review(d, 'reject')}>Reject</button>
          </div>
        </li>
      ))}</ul>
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
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={!!f.video_enabled} onChange={set('video_enabled')} /> Offers video consultations</label>
        {!isNew && (d.approval ?? 'approved') === 'approved' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={f.active} onChange={set('active')} /> Active (bookable)</label>}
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

function Patients({ initial = '' }) {
  const [q, setQ] = useState(initial)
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
