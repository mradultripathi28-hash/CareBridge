import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { patch } from '../api.js'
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
        {live && <button className="btn-ghost" onClick={() => onResched(a)}>Reschedule</button>}
        {live && <button className="btn-danger" onClick={() => onCancel(a)}>Cancel</button>}
      </div>
    </li>
  )
}

export default function PatientDashboard() {
  const TABS = ['appointments', 'records', 'labs', 'billing', 'payments', 'insurance']
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab = TABS.includes(asked) ? asked : 'appointments'
  const setTab = (k) => setParams({ tab: k }, { replace: true })
  return (
    <div className="space-y-6">
      <Tabs value={tab} onChange={setTab} tabs={[['appointments', 'Appointments'], ['records', 'Medical records'], ['labs', 'Lab reports'], ['billing', 'Billing'], ['payments', 'Payment history'], ['insurance', 'Insurance & profile']]} />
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
