import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { get, patch, put, download } from '../api.js'
import { useAuth } from '../auth.jsx'
import { useFetch, Loading, ErrorMsg, StatusBadge, Stat, Tabs, fmtDate, fmtTime, todayISO, DAYS } from '../ui.jsx'
import { ConsultationModal, HistoryModal } from './Consultation.jsx'

// Completing a visit happens by finalizing the consultation, not by a status button.
const NEXT = { pending: [['confirmed', 'Confirm']], confirmed: [['checked-in', 'Check in']], 'checked-in': [] }

export default function DoctorDashboard() {
  const { user } = useAuth()
  const [date, setDate] = useState(todayISO())
  const [tab, setTab] = useState('schedule')
  const stats = useFetch('/doctor/stats')
  const appts = useFetch(`/doctor/appointments?date=${date}`)
  const [msg, setMsg] = useState('')
  const [consult, setConsult] = useState(null)
  const [history, setHistory] = useState(null)

  const act = async (a, status) => {
    setMsg('')
    try { await patch(`/appointments/${a.id}/status`, { status }); appts.reload(); stats.reload() }
    catch (e) { setMsg(e.message) }
  }
  const cancel = async (a) => {
    if (!window.confirm(`Cancel ${a.patient_name}'s appointment at ${fmtTime(a.start_time)}?`)) return
    setMsg('')
    try { await patch(`/appointments/${a.id}/cancel`); appts.reload(); stats.reload() } catch (e) { setMsg(e.message) }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold text-brand-dark">{user.name}</h1>
      {stats.data && (
        <div className="grid gap-4 sm:grid-cols-4">
          <Stat label="Today's appointments" value={stats.data.today} />
          <Stat label="Completed today" value={stats.data.completed_today} />
          <Stat label="Awaiting confirmation" value={stats.data.pending} />
          <Stat label="Patients seen / booked" value={stats.data.patients} />
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[['schedule', 'Appointments'], ['labs', 'Lab requests'], ['availability', 'My availability']]} />

      {tab === 'schedule' ? (
        <section className="card">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div><label className="label" htmlFor="d">Day</label><input id="d" type="date" className="input" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
            <button className="btn-ghost" onClick={() => setDate(todayISO())}>Today</button>
          </div>
          <ErrorMsg>{msg}</ErrorMsg>
          {appts.loading || appts.error ? <Loading error={appts.error} retry={appts.reload} />
            : appts.data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No appointments on {fmtDate(date)}.</p>
            : (
              <ul>
                {appts.data.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
                    <div>
                      <p className="font-semibold">{fmtTime(a.start_time)} — {a.patient_name}{a.consult_mode === 'video' && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Video</span>}</p>
                      <p className="text-sm text-gray-600">{a.patient_phone ?? 'No phone'} · ID {a.code}{a.reason ? ` · “${a.reason}”` : ''}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={a.status} />
                      {(NEXT[a.status] ?? []).map(([s, l]) => <button key={s} className="btn" onClick={() => act(a, s)}>{l}</button>)}
                      {a.consult_mode === 'video' && ['confirmed', 'checked-in'].includes(a.status) && <Link className="btn" to={`/video/${a.id}`}>Join video</Link>}
                      {['confirmed', 'checked-in'].includes(a.status) && <button className="btn" onClick={() => setConsult(a)}>Consultation</button>}
                      {a.status !== 'cancelled' && <button className="btn-ghost" onClick={() => setHistory(a)}>History</button>}
                      {['pending', 'confirmed'].includes(a.status) && <button className="btn-danger" onClick={() => cancel(a)}>Cancel</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </section>
      ) : tab === 'labs' ? <DoctorLabs /> : <Availability />}
      {consult && <ConsultationModal appt={consult} onClose={() => setConsult(null)} onDone={() => { setConsult(null); appts.reload(); stats.reload() }} />}
      {history && <HistoryModal appt={history} onClose={() => setHistory(null)} />}
    </div>
  )
}

function DoctorLabs() {
  const { data, error, loading, reload } = useFetch('/lab/doctor')
  const [msg, setMsg] = useState('')
  if (loading || error) return <Loading error={error} retry={reload} />
  return (
    <section className="card">
      <ErrorMsg>{msg}</ErrorMsg>
      {data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No lab requests yet. Request tests from a consultation.</p> : (
        <ul>
          {data.map((l) => (
            <li key={l.id} className="border-b border-gray-100 py-3 last:border-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{l.test_name} <span className="font-normal text-gray-500">· {l.patient_name}</span></p>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${l.status === 'completed' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{l.status}</span>
              </div>
              {l.result_text && <p className="mt-1 text-sm whitespace-pre-wrap text-gray-700">{l.result_text}</p>}
              {l.has_file && <button className="btn-ghost mt-2" onClick={() => download(`/lab/${l.id}/file`, l.file_name).catch((e) => setMsg(e.message))}>Download {l.file_name}</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Availability() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    get('/doctor/availability').then((d) => {
      const by = Object.fromEntries(d.map((x) => [x.weekday, x]))
      setRows(DAYS.map((_, i) => by[i] ? { on: true, ...by[i] } : { on: false, weekday: i, start_time: '09:00', end_time: '13:00', slot_minutes: 30 }))
    }).catch((e) => setErr(e.message))
  }, [])

  if (!rows) return <Loading error={err} />
  const upd = (i, k, v) => { setSaved(false); setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r))) }
  const save = async () => {
    setErr(''); setSaved(false); setBusy(true)
    try {
      await put('/doctor/availability', { days: rows.filter((r) => r.on).map(({ on, ...r }) => ({ ...r, slot_minutes: Number(r.slot_minutes) })) })
      setSaved(true)
    } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <p className="mb-4 text-sm text-gray-600">Set the days and hours patients can book. Existing appointments are not affected.</p>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={r.weekday} className="flex flex-wrap items-center gap-3">
            <label className="flex w-32 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={r.on} onChange={(e) => upd(i, 'on', e.target.checked)} />{DAYS[i]}
            </label>
            <input aria-label={`${DAYS[i]} start`} type="time" className="input w-32" disabled={!r.on} value={r.start_time} onChange={(e) => upd(i, 'start_time', e.target.value)} />
            <span className="text-gray-400">to</span>
            <input aria-label={`${DAYS[i]} end`} type="time" className="input w-32" disabled={!r.on} value={r.end_time} onChange={(e) => upd(i, 'end_time', e.target.value)} />
            <select aria-label={`${DAYS[i]} slot length`} className="input w-28" disabled={!r.on} value={r.slot_minutes} onChange={(e) => upd(i, 'slot_minutes', e.target.value)}>
              {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="mt-4"><ErrorMsg>{err}</ErrorMsg></div>
      <div className="mt-4 flex items-center gap-3">
        <button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save availability'}</button>
        {saved && <span className="text-sm font-medium text-green-700">Saved ✓</span>}
      </div>
    </section>
  )
}
