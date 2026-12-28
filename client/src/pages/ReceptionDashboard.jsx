// Front desk: who is arriving, who is waiting, walk-in bookings, patient registration and payments at the counter.
import { useEffect, useState } from 'react'
import { patch, post } from '../api.js'
import { useFetch, Loading, ErrorMsg, StatusBadge, Modal, fmtDate, fmtTime, inr } from '../ui.jsx'
import { Shell, useTab } from '../Shell.jsx'
import { Walkin } from './AdminDashboard.jsx'
import { ChangePassword, NotificationPrefs } from './InsuranceProfile.jsx'

const NAV = [['Front desk', [['queue', 'Queue', 'list'], ['patients', 'Patients', 'users'], ['payments', 'Payments', 'money']]], ['My account', [['account', 'Account', 'user']]]]
const TITLES = { queue: 'Reception', patients: 'Patients', payments: 'Payments', account: 'Account' }

export function ReceptionDashboard() {
  const [tab, setTab] = useTab(Object.keys(TITLES))
  const [search, setSearch] = useState('')
  const [booking, setBooking] = useState(false)
  const [register, setRegister] = useState(false)
  const [version, setVersion] = useState(0) // remounts the open section after something is created
  const created = () => { setBooking(false); setRegister(false); setVersion((v) => v + 1) }
  return (
    <Shell groups={NAV} tab={tab} onTab={(k) => { setSearch(''); setTab(k) }} title={TITLES[tab]}
      onSearch={(q) => { setSearch(q); setVersion((v) => v + 1); setTab('patients') }}
      actions={<><button className="btn" onClick={() => setBooking(true)}>+ Walk-in booking</button><button className="btn-ghost" onClick={() => setRegister(true)}>Register patient</button></>}>
      <div key={version} className="space-y-5">
        {tab === 'queue' && <Queue />}
        {tab === 'patients' && <Patients initial={search} />}
        {tab === 'payments' && <Payments />}
        {tab === 'account' && <><NotificationPrefs /><ChangePassword /></>}
      </div>
      {booking && <Walkin patientsUrl="/reception/patients" onClose={() => setBooking(false)} onDone={created} />}
      {register && <Register onClose={() => setRegister(false)} onDone={created} />}
    </Shell>
  )
}

const groupOf = (a) => a.status === 'checked-in' ? (a.called_at ? 'doctor' : 'waiting') : a.status === 'completed' ? 'done' : a.status === 'cancelled' ? 'cancelled' : 'due'

function Queue() {
  const { data, error, loading, reload } = useFetch('/reception/today')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setInterval(reload, 30_000); return () => clearInterval(t) }, [reload])
  if (!data) return <Loading error={error} retry={reload} />

  const act = async (fn) => { setMsg(''); setBusy(true); try { await fn() } catch (e) { setMsg(e.message) } finally { setBusy(false); reload() } }
  const status = (a, s) => act(() => patch(`/appointments/${a.id}/status`, { status: s }))
  const cancel = (a) => window.confirm(`Cancel ${a.patient_name}'s appointment at ${fmtTime(a.start_time)}?`) && act(() => patch(`/appointments/${a.id}/cancel`))
  const by = (g) => data.appointments.filter((a) => groupOf(a) === g)
  const waiting = by('waiting').sort((x, y) => new Date(x.checked_in_at) - new Date(y.checked_in_at))
  const since = (a) => Math.max(0, Math.round((Date.now() - new Date(a.checked_in_at)) / 60000))

  const table = (title, rows, empty, actions) => (
    <section className="card">
      <h2 className="mb-3 font-semibold text-brand">{title} ({rows.length})</h2>
      {rows.length === 0 ? <p className="py-3 text-center text-sm text-gray-500">{empty}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Token</th><th className="pr-3">Time</th><th className="pr-3">Patient</th><th className="pr-3">Doctor</th><th className="pr-3">Status</th><th /></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id} className="border-b border-gray-100 align-middle">
                <td className="py-2 pr-3 text-lg font-bold text-brand-dark">{a.token_no ?? '—'}</td>
                <td className="pr-3">{fmtTime(a.start_time)}</td>
                <td className="pr-3">{a.patient_name}<br /><span className="text-gray-500">{a.patient_phone ?? a.code}</span></td>
                <td className="pr-3">{a.doctor_name}<br /><span className="text-gray-500">{a.department}</span></td>
                <td className="pr-3"><StatusBadge status={a.status} />{a.status === 'checked-in' && !a.called_at && <span className="block text-xs text-gray-500">waiting {since(a)} min</span>}</td>
                <td className="space-x-2 text-right whitespace-nowrap">{actions?.(a)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </section>
  )

  return (
    <>
      <p className="text-sm text-gray-600">Today, {fmtDate(data.date)}. The list refreshes every 30 seconds.</p>
      <ErrorMsg>{msg || error}</ErrorMsg>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[['Due to arrive', by('due').length], ['Waiting', waiting.length], ['With the doctor', by('doctor').length], ['Seen', by('done').length]].map(([l, n]) => (
          <div key={l} className="card"><dt className="text-sm text-gray-500">{l}</dt><dd className="text-2xl font-bold text-brand-dark">{n}</dd></div>))}
      </dl>
      {table('Waiting room', waiting, 'Nobody is waiting.', (a) => <button className="btn" disabled={busy} onClick={() => act(() => post(`/reception/call/${a.id}`, {}))}>Send in</button>)}
      {table('Due to arrive', by('due'), 'No more arrivals expected.', (a) => <>
        {a.status === 'pending' && <button className="btn-ghost" disabled={busy} onClick={() => status(a, 'confirmed')}>Confirm</button>}
        {a.status === 'confirmed' && <button className="btn" disabled={busy} onClick={() => status(a, 'checked-in')}>Check in</button>}
        <button className="btn-danger" disabled={busy} onClick={() => cancel(a)}>Cancel</button>
      </>)}
      {table('With the doctor', by('doctor'), 'No one is with a doctor.')}
      {by('done').length > 0 && table('Seen today', by('done'), '')}
      {loading && <span className="sr-only" role="status">Refreshing</span>}
    </>
  )
}

function Register({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', dob: '', gender: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const go = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await post('/reception/patients', f); onDone() } catch (ex) { setErr(ex.message) } finally { setBusy(false) } }
  return (
    <Modal title="Register a patient" onClose={onClose}>
      <form onSubmit={go} className="space-y-3">
        <p className="text-sm text-gray-600">The patient receives an e-mail to choose their own password.</p>
        <div><label className="label" htmlFor="rc-n">Full name *</label><input id="rc-n" required className="input" value={f.name} onChange={set('name')} /></div>
        <div><label className="label" htmlFor="rc-e">Email *</label><input id="rc-e" type="email" required className="input" value={f.email} onChange={set('email')} /></div>
        <div><label className="label" htmlFor="rc-p">Phone</label><input id="rc-p" type="tel" className="input" value={f.phone} onChange={set('phone')} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="rc-d">Date of birth</label><input id="rc-d" type="date" className="input" value={f.dob} onChange={set('dob')} /></div>
          <div><label className="label" htmlFor="rc-g">Gender</label><select id="rc-g" className="input" value={f.gender} onChange={set('gender')}>
            <option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option><option value="undisclosed">Prefer not to say</option></select></div>
        </div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Registering…' : 'Register'}</button></div>
      </form>
    </Modal>
  )
}

function Patients({ initial }) {
  const [q, setQ] = useState(initial)
  const { data, error, reload } = useFetch(`/reception/patients?q=${encodeURIComponent(q)}`)
  const [err, setErr] = useState('')
  const editPhone = async (p) => {
    const phone = window.prompt(`Phone number for ${p.name}`, p.phone ?? '')
    if (phone === null) return
    setErr('')
    try { await patch(`/reception/patients/${p.id}`, { phone }); reload() } catch (e) { setErr(e.message) }
  }
  return (
    <section className="card">
      <div className="mb-4 max-w-sm"><label className="label" htmlFor="rq">Search patients</label><input id="rq" className="input" placeholder="Name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <ErrorMsg>{err}</ErrorMsg>
      {!data ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No patients found.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Email</th><th className="pr-3">Phone</th><th /></tr></thead>
            <tbody>{data.map((p) => (
              <tr key={p.id} className="border-b border-gray-100">
                <td className="py-2 pr-3">{p.name}{!p.active && <span className="ml-2 text-xs text-gray-500">(blocked)</span>}</td>
                <td className="pr-3">{p.email}</td><td className="pr-3">{p.phone ?? '—'}</td>
                <td className="text-right"><button className="btn-ghost" onClick={() => editPhone(p)}>Edit phone</button></td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Payments() {
  const { data, error, reload } = useFetch('/reception/invoices')
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)
  const take = async (i, method) => {
    if (!method || !window.confirm(`Record ${inr(i.payable)} received by ${method} for ${i.number}?`)) return
    setMsg(''); setOk(''); setBusy(true)
    try { await post(`/billing/${i.id}/pay`, { method }); setOk(`Recorded ${inr(i.payable)} for ${i.number}.`) } catch (e) { setMsg(e.message) } finally { setBusy(false); reload() }
  }
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand">To collect</h2>
      <p className="mb-3 text-sm text-gray-600">Record a payment only after you have received the money.</p>
      <ErrorMsg>{msg}</ErrorMsg>
      {ok && <p className="mb-3 rounded-md bg-green-50 p-3 text-sm text-green-800" role="status">{ok}</p>}
      {!data ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">Nothing to collect.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Invoice</th><th className="pr-3">Patient</th><th className="pr-3">Amount</th><th /></tr></thead>
            <tbody>{data.map((i) => (
              <tr key={i.id} className="border-b border-gray-100">
                <td className="py-2 pr-3">{i.number}<br /><span className="text-gray-500">{fmtDate(i.date)}</span></td>
                <td className="pr-3">{i.patient_name}<br /><span className="text-gray-500">{i.patient_phone ?? ''}</span></td>
                <td className="pr-3 font-semibold">{inr(i.payable)}</td>
                <td className="text-right">{i.under_review ? <span className="text-xs text-amber-700">Insurance claim under review</span> : (
                  <select aria-label={`Take payment for ${i.number}`} className="input max-w-44" value="" disabled={busy} onChange={(e) => take(i, e.target.value)}>
                    <option value="">Take payment…</option><option value="cash">Cash</option><option value="card">Card</option><option value="upi">UPI</option>
                  </select>)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}
