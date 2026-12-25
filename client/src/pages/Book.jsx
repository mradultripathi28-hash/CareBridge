import { Icon } from '../icons.jsx'
import { useEffect, useState } from 'react'
import { Link, useSearchParams, useLocation } from 'react-router-dom'
import { useAuth } from '../auth.jsx'
import { get, post } from '../api.js'
import { useFetch, Loading, ErrorMsg, SlotPicker, fmtDate, fmtTime, inr } from '../ui.jsx'

export default function Book() {
  const { user } = useAuth()
  const loc = useLocation()
  const [params] = useSearchParams()
  const deps = useFetch('/departments')
  const [depId, setDepId] = useState('')
  const [doctorId, setDoctorId] = useState(params.get('doctor') ?? '')
  const [doctors, setDoctors] = useState([])
  const [slot, setSlot] = useState({ date: '', time: '' })
  const [reason, setReason] = useState('')
  const [mode, setMode] = useState('in-person')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)

  // Deep link: /book?doctor=ID preselects the doctor's department.
  useEffect(() => {
    if (!params.get('doctor')) return
    get(`/doctors/${encodeURIComponent(params.get('doctor'))}`).then((d) => setDepId(String(d.department_id))).catch(() => setDoctorId(''))
  }, [params])

  useEffect(() => {
    if (!depId) { setDoctors([]); return }
    get(`/doctors?department=${depId}`).then(setDoctors).catch((e) => setErr(e.message))
  }, [depId])

  const doctor = doctors.find((d) => String(d.id) === String(doctorId))

  if (user && user.role !== 'patient')
    return <p className="card text-center text-gray-600">Booking is available to patient accounts. Admins can create walk-in bookings from the admin dashboard.</p>

  if (done) return (
    <div className="card mx-auto max-w-lg text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-2xl text-green-700"><Icon name="check" className="size-6" /></div>
      <h1 className="text-2xl font-bold text-brand-dark">Appointment requested</h1>
      <p className="mt-1 text-sm text-gray-600">Your appointment ID is</p>
      <p className="my-2 text-3xl font-extrabold tracking-wider text-brand">{done.code}</p>
      <p className="text-sm">{done.doctor_name} · {done.department}<br />{fmtDate(done.date)} at {fmtTime(done.start_time)}{done.consult_mode === 'video' ? ' · Video call' : ''}</p>
      {done.consult_mode === 'video' && <p className="mt-1 text-xs text-gray-500">Join from your dashboard starting 15 minutes before, once the clinic confirms.</p>}
      <p className="mt-2 text-xs text-gray-500">Status: pending confirmation from the clinic.</p>
      <div className="mt-5 flex justify-center gap-3">
        <Link to="/patient" className="btn">View my appointments</Link>
        <button className="btn-ghost" onClick={() => { setDone(null); setSlot({ date: '', time: '' }); setReason('') }}>Book another</button>
      </div>
    </div>
  )

  const confirm = async () => {
    setErr(''); setBusy(true)
    try { setDone(await post('/appointments', { doctorId: Number(doctorId), date: slot.date, time: slot.time, reason, mode: doctor.video_enabled ? mode : 'in-person' })) }
    catch (e) {
      setErr(e.message)
      if (e.status === 409) setSlot((s) => ({ ...s, time: '' }))   // slot taken: force re-pick
    } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-3xl font-bold text-brand-dark">Book an appointment</h1>
      <div className="space-y-6">
        <section className="card">
          <h2 className="mb-3 font-semibold text-brand">1. Department &amp; doctor</h2>
          {deps.loading || deps.error ? <Loading error={deps.error} retry={deps.reload} /> : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label" htmlFor="bdep">Department</label>
                <select id="bdep" className="input" value={depId} onChange={(e) => { setDepId(e.target.value); setDoctorId(''); setSlot({ date: '', time: '' }) }}>
                  <option value="">Select…</option>
                  {deps.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select></div>
              <div><label className="label" htmlFor="bdoc">Doctor</label>
                <select id="bdoc" className="input" value={doctorId} disabled={!depId} onChange={(e) => { setDoctorId(e.target.value); setSlot({ date: '', time: '' }) }}>
                  <option value="">Select…</option>
                  {doctors.map((d) => <option key={d.id} value={d.id}>{d.name} — {inr(d.fee)}</option>)}
                </select></div>
            </div>
          )}
          {doctor && <p className="mt-3 rounded-lg bg-brand-soft p-3 text-sm"><strong>{doctor.name}</strong> · {doctor.speciality} · {doctor.experience_years} yrs · Fee {inr(doctor.fee)}<br /><span className="text-gray-600">{doctor.bio}</span></p>}
        </section>

        {doctor && (
          <section className="card">
            <h2 className="mb-3 font-semibold text-brand">2. Date &amp; time</h2>
            <SlotPicker doctorId={doctor.id} date={slot.date} time={slot.time} onChange={setSlot} />
          </section>
        )}

        {doctor && slot.time && (
          <section className="card">
            <h2 className="mb-3 font-semibold text-brand">3. Visit details</h2>
            {doctor.video_enabled && (
              <fieldset className="mb-4">
                <legend className="label">Consultation type</legend>
                <div className="flex gap-4 text-sm">
                  {[['in-person', 'In person'], ['video', 'Video call']].map(([v, l]) => (
                    <label key={v} className="flex flex-wrap items-center gap-2"><input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} />{l}</label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="label" htmlFor="reason">Reason for visit (optional)</label>
            <textarea id="reason" rows={3} maxLength={500} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className="mt-3 text-sm text-gray-600">{doctor.name} · {fmtDate(slot.date)} at {fmtTime(slot.time)} · {inr(doctor.fee)} payable at the clinic</p>
            <div className="mt-3"><ErrorMsg>{err}</ErrorMsg></div>
            {user ? (
              <button className="btn mt-4" onClick={confirm} disabled={busy}>{busy ? 'Booking…' : 'Confirm booking'}</button>
            ) : (
              <p className="mt-4 text-sm">
                Please <Link className="font-semibold text-brand" to="/login" state={{ from: loc.pathname + loc.search }}>sign in</Link> or{' '}
                <Link className="font-semibold text-brand" to="/register">register</Link> to confirm.
              </p>
            )}
          </section>
        )}
        {!(doctor && slot.time) && err && <ErrorMsg>{err}</ErrorMsg>}
      </div>
    </div>
  )
}
