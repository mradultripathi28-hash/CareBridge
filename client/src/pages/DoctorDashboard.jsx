import { useEffect, useState } from 'react'
import { Shell, useTab } from '../Shell.jsx'
import { DoctorProfile } from './HealthProfile.jsx'
import { Link } from 'react-router-dom'
import { get, patch, put, post, del, download } from '../api.js'
import { useAuth } from '../auth.jsx'
import { useFetch, Loading, ErrorMsg, StatusBadge, Stat, fmtDate, fmtTime, todayISO, DAYS } from '../ui.jsx'
import { ChangePassword, NotificationPrefs } from './InsuranceProfile.jsx'
import { ConsultationModal, HistoryModal } from './Consultation.jsx'
import DoctorListing from './DoctorListing.jsx'

// Completing a visit happens by finalizing the consultation, not by a status button.
const NEXT = { pending: [['confirmed', 'Confirm']], confirmed: [['checked-in', 'Check in']], 'checked-in': [] }

const NAV = [
  ['Main menu', [['schedule', 'Appointments', 'calendar'], ['patients', 'My patients', 'users'], ['followups', 'Follow-ups', 'clock'], ['labs', 'Lab requests', 'flask']]],
  ['My practice', [['listing', 'My listing', 'steth'], ['availability', 'Availability & time off', 'clock'], ['account', 'Account', 'user']]],
]

export default function DoctorDashboard() {
  const { user } = useAuth()
  const [date, setDate] = useState(todayISO())
  const [tab, setTab] = useTab(NAV.flatMap(([, i]) => i.map(([k]) => k)))
  const [view, setView] = useState('day')
  const stats = useFetch('/doctor/stats')
  const listing = useFetch('/doctor/listing')
  const approval = listing.data?.approval
  const endDate = (() => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 6); return d.toISOString().slice(0, 10) })()
  const appts = useFetch(view === 'week' ? `/doctor/appointments?from=${date}&to=${endDate}` : `/doctor/appointments?date=${date}`)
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
    <Shell tab={tab} onTab={setTab} title={tab === 'schedule' ? 'Doctor dashboard' : NAV.flatMap(([, i]) => i).find(([k]) => k === tab)[1]}
      groups={NAV}>
      {approval && approval !== 'approved' && (
        <div role="status" className={`rounded-xl border p-4 text-sm ${approval === 'rejected' ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <p className="font-semibold">{approval === 'rejected' ? 'Your listing was not approved' : 'Your listing is waiting for approval'}</p>
          <p>{approval === 'rejected' ? `${listing.data.review_note} Correct the details and resubmit.` : 'Patients cannot see or book you yet. You can set your availability in the meantime.'}</p>
          {tab !== 'listing' && <button className="btn-ghost mt-2" onClick={() => setTab('listing')}>Open my listing</button>}
        </div>
      )}

      {tab === 'schedule' && stats.data && (
        <div className="grid gap-4 sm:grid-cols-4">
          <Stat label="Today's appointments" value={stats.data.today} />
          <Stat label="Completed today" value={stats.data.completed_today} />
          <Stat label="Awaiting confirmation" value={stats.data.pending} />
          <Stat label="Patients seen / booked" value={stats.data.patients} />
        </div>
      )}

      {tab === 'schedule' ? (
        <section className="card">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div><label className="label" htmlFor="d">Day</label><input id="d" type="date" className="input" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
            <button className="btn-ghost" onClick={() => setDate(todayISO())}>Today</button>
            <div className="segmented" role="group" aria-label="View">
              <button className="segment" aria-pressed={view === 'day'} onClick={() => setView('day')}>Day</button>
              <button className="segment" aria-pressed={view === 'week'} onClick={() => setView('week')}>7 days</button>
            </div>
          </div>
          <ErrorMsg>{msg}</ErrorMsg>
          {appts.loading || appts.error ? <Loading error={appts.error} retry={appts.reload} />
            : appts.data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No appointments {view === 'week' ? `from ${fmtDate(date)} to ${fmtDate(endDate)}` : `on ${fmtDate(date)}`}.</p>
            : (
              <ul>
                {appts.data.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
                    <div>
                      <p className="font-semibold">{view === 'week' && <span className="mr-2 text-gray-500">{fmtDate(a.date)}</span>}{fmtTime(a.start_time)} — {a.patient_name}{a.status === 'checked-in' && a.token_no && <span className="ml-2 rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-800">Token {a.token_no}{a.called_at ? ' · sent in' : ' · waiting'}</span>}{a.consult_mode === 'video' && <span className="ml-2 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Video</span>}</p>
                      <p className="text-sm text-gray-600">{a.patient_phone ?? 'No phone'} · ID {a.code}{a.reason ? ` · “${a.reason}”` : ''}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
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
      ) : tab === 'listing' ? (listing.data ? <DoctorListing key={approval} listing={listing.data} onSaved={listing.reload} /> : <Loading error={listing.error} retry={listing.reload} />)
        : tab === 'labs' ? <DoctorLabs /> : tab === 'patients' ? <MyPatients onHistory={setHistory} /> : tab === 'followups' ? <FollowUps onHistory={setHistory} /> : tab === 'account' ? <><DoctorProfile /><NotificationPrefs /><ChangePassword /></> : <><Availability /><TimeOff /></>}
      {consult && <ConsultationModal appt={consult} onClose={() => setConsult(null)} onDone={() => { setConsult(null); appts.reload(); stats.reload() }} />}
      {history && <HistoryModal appt={history} onClose={() => setHistory(null)} />}
    </Shell>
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
              {l.amendments > 0 && <p className="mt-1 text-xs font-semibold text-amber-800">Corrected on {String(l.amended_at).slice(0, 10)}</p>}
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

function MyPatients({ onHistory }) {
  const [q, setQ] = useState('')
  const { data, error, loading, reload } = useFetch(`/doctor/patients?q=${encodeURIComponent(q.trim())}`)
  return (
    <section className="card">
      <div className="mb-4"><label className="label" htmlFor="pq">Search by name</label><input id="pq" className="input max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No patients found.</p> : (
        <ul>{data.map((p) => (
          <li key={p.patient_id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
            <div><p className="font-semibold">{p.patient_name}</p>
              <p className="text-sm text-gray-600">{p.patient_phone ?? 'No phone'} · {p.visits} completed visit{p.visits === 1 ? '' : 's'}{p.last_visit ? ` · last ${fmtDate(p.last_visit)}` : ''}{p.next_visit ? ` · next ${fmtDate(p.next_visit)}` : ''}</p></div>
            <button className="btn-ghost" onClick={() => onHistory({ patient_id: p.patient_id, patient_name: p.patient_name })}>History</button>
          </li>))}</ul>
      )}
    </section>
  )
}

function FollowUps({ onHistory }) {
  const { data, error, loading, reload } = useFetch('/doctor/followups')
  if (loading || error) return <Loading error={error} retry={reload} />
  return (
    <section className="card">
      <p className="mb-3 text-sm text-gray-600">Patients you asked to come back who have not booked since. Overdue ones are marked.</p>
      {data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No follow-ups waiting.</p> : (
        <ul>{data.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
            <div><p className="font-semibold">{f.patient_name} <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${f.overdue ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>{f.overdue ? 'Overdue' : 'Due'} {fmtDate(f.follow_up_date)}</span></p>
              <p className="text-sm text-gray-600">{f.diagnosis}{f.treatment_plan ? ` · ${f.treatment_plan}` : ''}</p></div>
            <button className="btn-ghost" onClick={() => onHistory({ patient_id: f.patient_id, patient_name: f.patient_name })}>History</button>
          </li>))}</ul>
      )}
    </section>
  )
}

function TimeOff() {
  const { data, error, loading, reload } = useFetch('/doctor/time-off')
  const [f, setF] = useState({ from: todayISO(), to: todayISO(), reason: '', cancelAffected: false })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    try {
      const r = await post('/doctor/time-off', f)
      setMsg(r.cancelled ? `Time off added. ${r.cancelled} appointment${r.cancelled === 1 ? '' : 's'} cancelled and the patients told.`
        : r.affected.length ? `Time off added. ${r.affected.length} booked appointment${r.affected.length === 1 ? ' is' : 's are'} still in this period: ${r.affected.map((a) => `${a.patient_name} (${fmtDate(a.date)} ${fmtTime(a.start_time)})`).join(', ')}. Cancel or reschedule them from the Appointments tab.` : 'Time off added.')
      reload()
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  const remove = async (id) => { setErr(''); try { await del(`/doctor/time-off/${id}`); reload() } catch (ex) { setErr(ex.message) } }
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand-dark">Time off</h2>
      <p className="mb-3 text-sm text-gray-600">Patients cannot book you on these days.</p>
      <ErrorMsg>{err}</ErrorMsg>
      {msg && <p role="status" className="mb-3 rounded-md bg-green-50 p-3 text-sm text-green-800">{msg}</p>}
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="tf">From</label><input id="tf" type="date" required min={todayISO()} className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></div>
        <div><label className="label" htmlFor="tt">To</label><input id="tt" type="date" required min={f.from} className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        <div className="min-w-48 flex-1"><label className="label" htmlFor="tr">Reason (optional)</label><input id="tr" maxLength={200} className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={f.cancelAffected} onChange={(e) => setF({ ...f, cancelAffected: e.target.checked })} />Cancel booked appointments and tell patients</label>
        <button className="btn" disabled={busy}>Add time off</button>
      </form>
      {error ? <Loading error={error} retry={reload} /> : !loading && data.length > 0 && (
        <ul className="mt-4 divide-y divide-gray-100 text-sm">{data.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{fmtDate(t.from_date)}{t.to_date !== t.from_date ? ` – ${fmtDate(t.to_date)}` : ''}{t.reason ? ` · ${t.reason}` : ''}</span>
            <button className="btn-ghost" onClick={() => remove(t.id)}>Remove</button></li>))}</ul>
      )}
    </section>
  )
}
