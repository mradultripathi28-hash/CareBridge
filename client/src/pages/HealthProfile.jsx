import { useEffect, useState } from 'react'
import { get, put, post } from '../api.js'
import { ErrorMsg, Loading, Modal } from '../ui.jsx'

export const GENDERS = [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['undisclosed', 'Prefer not to say']]
export const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
export const BLANK = { dob: '', gender: '', blood_group: '', address: '', emergency_name: '', emergency_phone: '', allergies: '', conditions: '' }
export const fromApi = (p) => ({ ...BLANK, ...Object.fromEntries(Object.entries(p ?? {}).filter(([k]) => k in BLANK).map(([k, v]) => [k, v ?? ''])) })

// The shared fields. `pre` keeps ids unique when two forms are on screen.
export function ProfileFields({ f, set, pre = 'hp' }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><label className="label" htmlFor={`${pre}-dob`}>Date of birth</label><input id={`${pre}-dob`} type="date" max={new Date().toISOString().slice(0, 10)} className="input" value={f.dob} onChange={set('dob')} /></div>
      <div><label className="label" htmlFor={`${pre}-g`}>Gender</label>
        <select id={`${pre}-g`} className="input" value={f.gender} onChange={set('gender')}><option value="">Not set</option>{GENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
      <div><label className="label" htmlFor={`${pre}-b`}>Blood group</label>
        <select id={`${pre}-b`} className="input" value={f.blood_group} onChange={set('blood_group')}><option value="">Not known</option>{BLOOD.map((b) => <option key={b}>{b}</option>)}</select></div>
      <div><label className="label" htmlFor={`${pre}-a`}>Address</label><input id={`${pre}-a`} maxLength={300} className="input" value={f.address} onChange={set('address')} /></div>
      <div><label className="label" htmlFor={`${pre}-en`}>Emergency contact name</label><input id={`${pre}-en`} maxLength={100} className="input" value={f.emergency_name} onChange={set('emergency_name')} /></div>
      <div><label className="label" htmlFor={`${pre}-ep`}>Emergency contact phone</label><input id={`${pre}-ep`} type="tel" className="input" value={f.emergency_phone} onChange={set('emergency_phone')} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor={`${pre}-al`}>Allergies <span className="font-normal text-gray-500">(medicines, food, anything; separate with commas)</span></label>
        <input id={`${pre}-al`} maxLength={500} className="input" placeholder="e.g. Penicillin, peanuts" value={f.allergies} onChange={set('allergies')} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor={`${pre}-co`}>Ongoing medical conditions</label>
        <input id={`${pre}-co`} maxLength={500} className="input" placeholder="e.g. Diabetes, asthma" value={f.conditions} onChange={set('conditions')} /></div>
    </div>
  )
}

// Patient: their own demographics and health summary.
export function HealthProfile() {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  useEffect(() => { get('/patient/health-profile').then((p) => setF(fromApi(p))).catch((e) => setErr(e.message)) }, [])
  if (!f) return <section className="card"><Loading error={err} /></section>
  const set = (k) => (e) => { setOk(false); setF({ ...f, [k]: e.target.value }) }
  const save = async (e) => { e.preventDefault(); setErr(''); setOk(false); try { setF(fromApi(await put('/patient/health-profile', f))); setOk(true) } catch (ex) { setErr(ex.message) } }
  return (
    <form onSubmit={save} className="card space-y-3 lg:col-span-2">
      <h2 className="font-semibold text-brand">Health profile</h2>
      <p className="text-sm text-gray-600">Your doctors see this at the start of a visit, and the pharmacy sees your allergies. Keep it up to date.</p>
      <ProfileFields f={f} set={set} />
      <ErrorMsg>{err}</ErrorMsg>
      <div className="flex items-center gap-3"><button className="btn">Save</button>{ok && <span className="text-sm font-medium text-green-700" role="status">Saved ✓</span>}</div>
    </form>
  )
}

// Admin: register a patient at the front desk.
export function RegisterPatient({ onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', ...BLANK })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const go = async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await post('/admin/patients', f); onDone() } catch (ex) { setErr(ex.message) } finally { setBusy(false) } }
  return (
    <Modal title="Register a patient" onClose={onClose}>
      <form onSubmit={go} className="space-y-3">
        <p className="text-sm text-gray-600">The patient receives an e-mail to choose their own password. Nothing is shared in person.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="rp-n">Full name *</label><input id="rp-n" required className="input" value={f.name} onChange={set('name')} /></div>
          <div><label className="label" htmlFor="rp-e">Email *</label><input id="rp-e" type="email" required className="input" value={f.email} onChange={set('email')} /></div>
          <div><label className="label" htmlFor="rp-p">Phone</label><input id="rp-p" type="tel" className="input" value={f.phone} onChange={set('phone')} /></div>
        </div>
        <ProfileFields f={f} set={set} pre="rp" />
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Registering…' : 'Register'}</button></div>
      </form>
    </Modal>
  )
}

// Admin: one patient's administrative summary, with editable demographics.
export function PatientSummary({ id, onClose }) {
  const [d, setD] = useState(null)
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  useEffect(() => { get(`/admin/patients/${id}`).then((r) => { setD(r); setF(fromApi(r.profile)) }).catch((e) => setErr(e.message)) }, [id])
  if (!d) return <Modal title="Patient" onClose={onClose}><Loading error={err} /></Modal>
  const set = (k) => (e) => { setOk(false); setF({ ...f, [k]: e.target.value }) }
  const save = async (e) => { e.preventDefault(); setErr(''); setOk(false); try { await put(`/admin/patients/${id}/profile`, f); setOk(true) } catch (ex) { setErr(ex.message) } }
  const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`
  return (
    <Modal title={d.name} onClose={onClose}>
      <p className="text-sm text-gray-600">{d.email}{d.phone ? ` · ${d.phone}` : ''} · joined {d.joined}{d.profile.age != null ? ` · ${d.profile.age} years` : ''}{!d.active && ' · BLOCKED'}</p>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
        <div className="rounded-md bg-gray-50 p-2"><dt className="text-gray-500">Unpaid</dt><dd className="font-semibold">{inr(d.money.unpaid)}</dd></div>
        <div className="rounded-md bg-gray-50 p-2"><dt className="text-gray-500">Paid</dt><dd className="font-semibold">{inr(d.money.paid)}</dd></div>
        <div className="rounded-md bg-gray-50 p-2"><dt className="text-gray-500">Open requests</dt><dd className="font-semibold">{d.open_requests.length}</dd></div>
      </dl>
      <h3 className="mt-4 mb-1 text-sm font-semibold text-brand">Recent appointments</h3>
      {d.appointments.length === 0 ? <p className="text-sm text-gray-500">None yet.</p> : (
        <ul className="text-sm">{d.appointments.map((a) => <li key={a.id} className="flex justify-between border-b border-gray-100 py-1"><span>{a.date} · {a.doctor_name} <span className="text-gray-500">({a.department})</span></span><span className="capitalize text-gray-600">{a.status}</span></li>)}</ul>
      )}
      <form onSubmit={save} className="mt-4 space-y-3">
        <h3 className="text-sm font-semibold text-brand">Demographics and health summary</h3>
        <ProfileFields f={f} set={set} pre="ps" />
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex items-center gap-3"><button className="btn">Save</button>{ok && <span className="text-sm font-medium text-green-700" role="status">Saved ✓</span>}
          <span className="text-xs text-gray-500">Diagnoses and notes are not shown to administrators here.</span></div>
      </form>
    </Modal>
  )
}

// Doctor: the public profile patients see when choosing a doctor.
export function DoctorProfile() {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  useEffect(() => { get('/doctor/profile').then((p) => setF(p)).catch((e) => setErr(e.message)) }, [])
  if (!f) return <section className="card"><Loading error={err} /></section>
  const set = (k) => (e) => { setOk(false); setF({ ...f, [k]: e.target.value }) }
  const save = async (e) => { e.preventDefault(); setErr(''); setOk(false); try { setF({ ...f, ...(await put('/doctor/profile', { ...f, experience_years: Number(f.experience_years) })) }); setOk(true) } catch (ex) { setErr(ex.message) } }
  return (
    <form onSubmit={save} className="card space-y-3">
      <h2 className="font-semibold text-brand">Your profile</h2>
      <p className="text-sm text-gray-600">Shown to patients when they choose a doctor. {f.department} · consultation fee ₹{f.fee} (set by the clinic).</p>
      <div><label className="label" htmlFor="dp-s">Speciality</label><input id="dp-s" maxLength={100} className="input" value={f.speciality} onChange={set('speciality')} /></div>
      <div><label className="label" htmlFor="dp-y">Years of experience</label><input id="dp-y" type="number" min={0} max={70} className="input max-w-32" value={f.experience_years} onChange={set('experience_years')} /></div>
      <div><label className="label" htmlFor="dp-b">About you</label><textarea id="dp-b" rows={4} maxLength={1000} className="input" value={f.bio} onChange={set('bio')} /></div>
      <ErrorMsg>{err}</ErrorMsg>
      <div className="flex items-center gap-3"><button className="btn">Save</button>{ok && <span className="text-sm font-medium text-green-700" role="status">Saved ✓</span>}</div>
    </form>
  )
}
