import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { patch, download } from '../api.js'
import { useAuth } from '../auth.jsx'
import { useFetch, Loading, ErrorMsg, StatusBadge, Modal, SlotPicker, Tabs, fmtDate, fmtTime, todayISO, inr, Stat } from '../ui.jsx'
import { Records, Labs, Billing, Transactions } from './PatientTabs.jsx'
import { InsuranceProfile } from './InsuranceProfile.jsx'

function Row({ a, onCancel, onResched }) {
  const live = ['pending', 'confirmed'].includes(a.status)
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
      <div>
        <p className="font-semibold">{a.doctor_name} <span className="font-normal text-gray-500">· {a.department}</span>{a.consult_mode === 'video' && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Video</span>}</p>
        <p className="text-sm text-gray-600">{fmtDate(a.date)} at {fmtTime(a.start_time)} · {inr(a.fee)} · ID {a.code}</p>
        {a.reason && <p className="text-xs text-gray-500">“{a.reason}”</p>}
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge status={a.status} />
        {a.consult_mode === 'video' && ['confirmed', 'checked-in'].includes(a.status) && <Link className="btn" to={`/video/${a.id}`}>Join video</Link>}
        {live && <button className="btn-ghost" onClick={() => download(`/appointments/${a.id}/calendar.ics`, `appointment-${a.code}.ics`).catch(() => {})}>Add to calendar</button>}
        {a.status === 'completed' && <Link className="btn-ghost" to={`/book?doctor=${a.doctor_id}`}>Book again</Link>}
        {live && <button className="btn-ghost" onClick={() => onResched(a)}>Reschedule</button>}
        {live && <button className="btn-danger" onClick={() => onCancel(a)}>Cancel</button>}
      </div>
    </li>
  )
}

export default function PatientDashboard() {
  const TABS = ['overview', 'appointments', 'records', 'labs', 'billing', 'payments', 'insurance']
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab = TABS.includes(asked) ? asked : 'overview'
  const setTab = (k) => setParams({ tab: k }, { replace: true })
  return (
    <div className="space-y-6">
      <Tabs value={tab} onChange={setTab} tabs={[['overview', 'Overview'], ['appointments', 'Appointments'], ['records', 'Medical records'], ['labs', 'Lab reports'], ['billing', 'Billing'], ['payments', 'Payment history'], ['insurance', 'Insurance & profile']]} />
      {tab === 'overview' && <Overview go={setTab} />}
      {tab === 'insurance' && <InsuranceProfile />}
      {tab === 'appointments' && <Appointments />}
      {tab === 'records' && <Records />}
      {tab === 'labs' && <Labs />}
      {tab === 'billing' && <Billing />}
      {tab === 'payments' && <Transactions />}
    </div>
  )
}

function Appointments() {
  const { user } = useAuth()
  const { data, error, loading, reload } = useFetch('/appointments/mine')
  const [msg, setMsg] = useState('')
  const [resched, setResched] = useState(null)

  const cancel = async (a) => {
    if (!window.confirm(`Cancel your appointment with ${a.doctor_name} on ${fmtDate(a.date)}?`)) return
    setMsg('')
    try { await patch(`/appointments/${a.id}/cancel`); reload() } catch (e) { setMsg(e.message) }
  }

  if (loading || error) return <Loading error={error} retry={reload} />
  const today = todayISO()
  const upcoming = data.filter((a) => a.date >= today && ['pending', 'confirmed', 'checked-in'].includes(a.status)).reverse()
  const past = data.filter((a) => !upcoming.includes(a))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold text-brand-dark">Hello, {user.name.split(' ')[0]}</h1>
        <Link to="/book" className="btn">Book new appointment</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Upcoming" value={upcoming.length} />
        <Stat label="Completed visits" value={data.filter((a) => a.status === 'completed').length} />
        <Stat label="Total bookings" value={data.length} />
      </div>
      <ErrorMsg>{msg}</ErrorMsg>
      <section className="card">
        <h2 className="mb-2 font-semibold text-brand">Upcoming appointments</h2>
        {upcoming.length ? <ul>{upcoming.map((a) => <Row key={a.id} a={a} onCancel={cancel} onResched={setResched} />)}</ul>
          : <p className="py-4 text-sm text-gray-500">Nothing scheduled. <Link className="font-semibold text-brand" to="/book">Book your first appointment</Link>.</p>}
      </section>
      {past.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold text-brand">History</h2>
          <ul>{past.map((a) => <Row key={a.id} a={a} onCancel={cancel} onResched={setResched} />)}</ul>
        </section>
      )}
      {resched && <Reschedule a={resched} onClose={() => setResched(null)} onDone={() => { setResched(null); reload() }} />}
    </div>
  )
}

function Reschedule({ a, onClose, onDone }) {
  const [slot, setSlot] = useState({ date: '', time: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setErr(''); setBusy(true)
    try { await patch(`/appointments/${a.id}/reschedule`, slot); onDone() }
    catch (e) { setErr(e.message); if (e.status === 409) setSlot((s) => ({ ...s, time: '' })) }
    finally { setBusy(false) }
  }
  return (
    <Modal title={`Reschedule with ${a.doctor_name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-gray-600">Currently {fmtDate(a.date)} at {fmtTime(a.start_time)}</p>
      <SlotPicker doctorId={a.doctor_id} date={slot.date} time={slot.time} onChange={setSlot} />
      <div className="mt-3"><ErrorMsg>{err}</ErrorMsg></div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>Close</button>
        <button className="btn" disabled={!slot.time || busy} onClick={save}>{busy ? 'Saving…' : 'Confirm new time'}</button>
      </div>
    </Modal>
  )
}

function Overview({ go }) {
  const { user } = useAuth()
  const { data, error, loading, reload } = useFetch('/patient/overview')
  if (loading || error) return <Loading error={error} retry={reload} />
  const { next, due, labs, claimsInReview, unread, recent } = data
  const Tile = ({ label, value, hint, to }) => (
    <button onClick={() => go(to)} className="card text-left transition hover:shadow-md">
      <p className="text-sm text-gray-500">{label}</p><p className="text-2xl font-bold text-brand-dark">{value}</p>{hint && <p className="text-xs text-gray-500">{hint}</p>}
    </button>
  )
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold text-brand-dark">Hello, {user.name.split(' ')[0]}</h1>
        <Link to="/book" className="btn">Book new appointment</Link>
      </div>
      <section className="card" aria-label="Next appointment">
        <h2 className="mb-2 font-semibold text-brand">Next appointment</h2>
        {next ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{next.doctor_name} <span className="font-normal text-gray-500">· {next.department}</span>{next.consult_mode === 'video' && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Video</span>}</p>
              <p className="text-sm text-gray-600">{fmtDate(next.date)} at {fmtTime(next.start_time)} · ID {next.code}</p>
            </div>
            <div className="flex items-center gap-2"><StatusBadge status={next.status} />
              {next.consult_mode === 'video' && ['confirmed', 'checked-in'].includes(next.status) && <Link className="btn" to={`/video/${next.id}`}>Join video</Link>}
              <button className="btn-ghost" onClick={() => go('appointments')}>Manage</button></div>
          </div>
        ) : <p className="text-sm text-gray-500">Nothing scheduled. <Link className="font-semibold text-brand" to="/book">Book an appointment</Link>.</p>}
      </section>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="To pay" value={inr(due.amount)} hint={due.invoices ? `${due.invoices} unpaid invoice${due.invoices === 1 ? '' : 's'}` : 'Nothing due'} to="billing" />
        <Tile label="Lab reports" value={labs.recent} hint={labs.waiting ? `${labs.waiting} waiting for results · new in last 14 days` : 'new in last 14 days'} to="labs" />
        <Tile label="Insurance claims" value={claimsInReview} hint="under review" to="insurance" />
        <Tile label="Visits completed" value={data.completedVisits} hint="see Medical records" to="records" />
      </div>
      <section className="card" aria-label="Recent updates">
        <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold text-brand">Recent updates</h2>{unread > 0 && <span className="text-xs text-gray-500">{unread} unread in the bell</span>}</div>
        {recent.length ? <ul className="divide-y divide-gray-100">{recent.map((n) => <li key={n.id} className="py-2 text-sm"><p className="font-medium">{n.title}</p><p className="text-gray-600">{n.body}</p></li>)}</ul>
          : <p className="py-2 text-sm text-gray-500">No updates yet.</p>}
      </section>
    </div>
  )
}
