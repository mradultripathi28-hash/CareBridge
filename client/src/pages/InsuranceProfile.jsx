import { pushSupported, pushState, enablePush, disablePush } from '../push.js'
import { useEffect, useState } from 'react'
import { TwoStep } from './TwoStep.jsx'
import { HealthProfile } from './HealthProfile.jsx'
import { get, put, post, setToken, download } from '../api.js'
import { useAuth } from '../auth.jsx'
import { useFetch, Loading, ErrorMsg, inr, fmtDate } from '../ui.jsx'
import { ClaimDetail } from './ClaimDetail.jsx'

export function InsuranceProfile() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Policy />
      <Profile />
      <HealthProfile />
      <Claims />
      <NotificationPrefs />
      <PrivacyCard />
      <AccountRequests />
      <ChangePassword />
    </div>
  )
}

function Policy() {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  const [providers, setProviders] = useState([])
  useEffect(() => { get('/insurance/providers').then((r) => setProviders(r.providers)).catch(() => {}) }, [])
  useEffect(() => {
    get('/insurance/policy').then((p) => setF(p ?? { provider: '', provider_id: null, policy_number: '', member_id: '', valid_until: '' })).catch((e) => setErr(e.message))
  }, [])
  if (!f) return <Loading error={err} />
  const set = (k) => (e) => { setOk(false); setF({ ...f, [k]: e.target.value }) }
  const save = async (e) => {
    e.preventDefault(); setErr(''); setOk(false)
    try { setF(await put('/insurance/policy', f)); setOk(true) } catch (ex) { setErr(ex.message) }
  }
  return (
    <form onSubmit={save} className="card space-y-3">
      <h2 className="font-semibold text-brand">Insurance policy</h2>
      <div><label className="label" htmlFor="ipr">Insurer</label>
        <select id="ipr" className="input" value={f.provider_id ?? ''} onChange={(e) => { setOk(false); setF({ ...f, provider_id: e.target.value ? Number(e.target.value) : null }) }}>
          <option value="">{providers.length ? 'Other (type the name below)' : 'Type the name below'}</option>
          {providers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select></div>
      {!f.provider_id && <div><label className="label" htmlFor="ip">Insurer name</label><input id="ip" required className="input" value={f.provider} onChange={set('provider')} /></div>}
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="in">Policy number</label><input id="in" required className="input" value={f.policy_number} onChange={set('policy_number')} /></div>
        <div><label className="label" htmlFor="im">Member ID</label><input id="im" className="input" value={f.member_id} onChange={set('member_id')} /></div>
      </div>
      <div><label className="label" htmlFor="iv">Valid until</label><input id="iv" type="date" required className="input max-w-xs" value={f.valid_until} onChange={set('valid_until')} /></div>
      <ErrorMsg>{err}</ErrorMsg>
      <div className="flex items-center gap-3"><button className="btn">Save policy</button>{ok && <span className="text-sm font-medium text-green-700">Saved ✓</span>}</div>
      <p className="text-xs text-gray-500">Submit claims from the Billing tab on an unpaid invoice.</p>
    </form>
  )
}

function Profile() {
  const { user, refresh } = useAuth()
  const [f, setF] = useState({ phone: user.phone ?? '', abha_number: user.abha_number ?? '', abha_address: user.abha_address ?? '' })
  const [err, setErr] = useState('')
  const [ok, setOk] = useState(false)
  const set = (k) => (e) => { setOk(false); setF({ ...f, [k]: e.target.value }) }
  const save = async (e) => {
    e.preventDefault(); setErr(''); setOk(false)
    try { await refresh(f); setOk(true) } catch (ex) { setErr(ex.message) }
  }
  return (
    <form onSubmit={save} className="card space-y-3">
      <h2 className="font-semibold text-brand">Contact &amp; ABHA</h2>
      <div><label className="label" htmlFor="pp">Phone</label><input id="pp" type="tel" className="input" value={f.phone} onChange={set('phone')} /></div>
      <div><label className="label" htmlFor="pa">ABHA number (14 digits)</label><input id="pa" className="input" placeholder="12-3456-7890-1234" value={f.abha_number} onChange={set('abha_number')} /></div>
      <div><label className="label" htmlFor="ph">ABHA address</label><input id="ph" className="input" placeholder="yourname@abdm" value={f.abha_address} onChange={set('abha_address')} /></div>
      <ErrorMsg>{err}</ErrorMsg>
      <div className="flex items-center gap-3"><button className="btn">Save</button>{ok && <span className="text-sm font-medium text-green-700">Saved ✓</span>}</div>
      <p className="text-xs text-gray-500">ABHA details are saved for convenience only. They are not verified or linked with the ABDM network yet.</p>
    </form>
  )
}

function Claims() {
  const { data, error, loading, reload } = useFetch('/insurance/claims/mine')
  const [open, setOpen] = useState(null)
  return (
    <section className="card lg:col-span-2">
      <h2 className="mb-2 font-semibold text-brand">My claims</h2>
      {loading || error ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="text-sm text-gray-500">No claims yet.</p> : (
        <ul>
          {data.map((c) => (
            <li key={c.id} className="border-b border-gray-100 py-2 text-sm last:border-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{c.invoice_number} · {c.provider} · claimed {inr(c.claimed_amount)} · {fmtDate(c.date)}{c.note ? ` · “${c.note}”` : ''}</span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${c.status === 'approved' ? 'bg-green-100 text-green-800' : c.status === 'rejected' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                    {c.outcome === 'partially_approved' ? `partly approved ${inr(c.approved_amount)}` : c.status === 'approved' ? `approved ${inr(c.approved_amount)}` : c.status}
                  </span>
                  <button className="btn-ghost" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide' : 'Details'}</button>
                </span>
              </div>
              {open === c.id && <ClaimDetail claim={c} canUpload onChanged={reload} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function ChangePassword() {
  return <><PasswordForm /><TwoStep /></>
}

function PasswordForm() {
  const [f, setF] = useState({ current: '', password: '' })
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    try {
      const r = await post('/auth/change-password', f)
      setToken(r.token) // other sessions are signed out; keep this one
      setF({ current: '', password: '' }); setMsg('Password changed. Other devices have been signed out.')
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <h2 className="mb-3 text-lg font-semibold text-brand-dark">Change password</h2>
      <form onSubmit={submit} className="space-y-3">
        <ErrorMsg>{err}</ErrorMsg>
        {msg && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800" role="status">{msg}</p>}
        <div><label className="label" htmlFor="cur">Current password</label>
          <input id="cur" type="password" required autoComplete="current-password" className="input" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></div>
        <div><label className="label" htmlFor="np">New password</label>
          <input id="np" type="password" required minLength={8} autoComplete="new-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </section>
  )
}

function PushToggle() {
  const [state, setState] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { pushState().then(setState).catch(() => setState({ key: null, on: false })) }, [])
  const supported = pushSupported()
  const toggle = async (on) => {
    setMsg(''); setBusy(true)
    try { await (on ? enablePush(state.key) : disablePush()); setState(await pushState()) }
    catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  return (
    <label className="flex items-start gap-3 py-2 text-sm">
      <input type="checkbox" role="switch" className="switch" checked={Boolean(state?.on)} disabled={busy || !state?.key || !supported} onChange={(e) => toggle(e.target.checked)} />
      <span><b>Push on this device</b>{state && !state.key && <span className="ml-2 text-xs text-amber-700">not enabled on this site yet</span>}
        <span className="block text-gray-500">A pop-up from your browser when something changes, even if CareBridge is closed. It shows only a short title; details stay in the app.</span>
        {!supported && <span className="block text-amber-700">This browser does not support push. On iPhone, add CareBridge to the Home Screen first.</span>}
        {msg && <span className="block text-red-700" role="alert">{msg}</span>}</span>
    </label>
  )
}

export function NotificationPrefs() {
  const { data, error, loading, reload } = useFetch('/notifications/preferences')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  if (loading || error) return <Loading error={error} retry={reload} />
  const save = async (patch) => {
    setMsg(''); setBusy(true)
    try { await put('/notifications/preferences', patch); reload() } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand-dark">Notifications</h2>
      <p className="mb-3 text-sm text-gray-600">Appointment reminders and payment receipts always appear in the app. Choose where else you want them.</p>
      <ErrorMsg>{msg}</ErrorMsg>
      <PushToggle />
      <label className="flex items-start gap-3 py-2 text-sm">
        <input type="checkbox" role="switch" className="switch" checked={data.email} disabled={busy || Boolean(data.emailSuppressed)} onChange={(e) => save({ email: e.target.checked })} />
        <span><b>E-mail</b>{!data.emailAvailable && <span className="ml-2 text-xs text-amber-700">not enabled on this site yet</span>}
          <span className="block text-gray-500">Reminders, receipts and claim updates. Password-reset e-mails are always sent.</span>
          {data.emailSuppressed && <span className="block text-red-700">Your address was reported as undeliverable, so e-mail is paused. Contact the clinic.</span>}</span>
      </label>
      <label className="flex items-start gap-3 py-2 text-sm">
        <input type="checkbox" role="switch" className="switch" checked={data.sms} disabled={busy || (!data.sms && !data.hasPhone)} onChange={(e) => save({ sms: e.target.checked })} />
        <span><b>SMS</b>{!data.smsAvailable && <span className="ml-2 text-xs text-amber-700">not enabled on this site yet</span>}
          <span className="block text-gray-500">I agree to receive appointment reminders and payment receipts by text message on the mobile number in my profile. I can turn this off at any time.</span>
          {!data.hasPhone && <span className="block text-amber-700">Add a valid mobile number in your profile first.</span>}
          {data.sms && data.smsConsentAt && <span className="block text-xs text-gray-500">Consent given on {String(data.smsConsentAt).slice(0, 10)}.</span>}</span>
      </label>
    </section>
  )
}

function PrivacyCard() {
  const { data, error, loading, reload } = useFetch('/privacy/consents')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  if (loading || error) return <Loading error={error} retry={reload} />
  const change = async (purpose, granted) => {
    setMsg(''); setBusy(true)
    try { await post('/privacy/consents', { purpose, granted }); reload() } catch (e) { setMsg(e.message) } finally { setBusy(false) }
  }
  const sharing = data.find((c) => c.purpose === 'insurance_sharing')
  const notice = data.find((c) => c.purpose === 'privacy_notice')
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand-dark">Privacy &amp; my data</h2>
      <ErrorMsg>{msg}</ErrorMsg>
      <p className="py-1 text-sm text-gray-600">Privacy notice: {notice.granted ? `agreed on ${String(notice.at).slice(0, 10)}` : 'not recorded yet'} · <a className="underline" href="/privacy" target="_blank" rel="noreferrer">read it</a></p>
      {!notice.granted && <button className="btn-ghost mb-2" disabled={busy} onClick={() => change('privacy_notice', true)}>I agree to the privacy notice</button>}
      <label className="flex items-start gap-3 py-2 text-sm">
        <input type="checkbox" role="switch" className="switch" checked={sharing.granted} disabled={busy} onChange={(e) => change('insurance_sharing', e.target.checked)} />
        <span>{sharing.label}{sharing.at && <span className="block text-xs text-gray-500">Last changed {String(sharing.at).slice(0, 10)}.</span>}</span>
      </label>
      <div className="mt-3 border-t border-gray-100 pt-3">
        <button className="btn-ghost" onClick={() => download('/privacy/export', 'carebridge-my-data.json').catch((e) => setMsg(e.message))}>Download a copy of my data</button>
        <p className="mt-1 text-xs text-gray-500">A JSON file with your profile, visits, records, bills, claims and messages. Files such as lab reports are listed by name; download them from their own tabs.</p>
      </div>
    </section>
  )
}

function AccountRequests() {
  const { data, error, loading, reload } = useFetch('/patient/requests')
  const [kind, setKind] = useState('correction')
  const [detail, setDetail] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  if (loading || error) return <Loading error={error} retry={reload} />
  const submit = async (e) => {
    e.preventDefault(); setMsg(''); setBusy(true)
    try { await post('/patient/requests', { kind, detail }); setDetail(''); reload() } catch (ex) { setMsg(ex.message) } finally { setBusy(false) }
  }
  const label = { correction: 'Correct my information', closure: 'Close my account' }
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand-dark">Requests to the clinic</h2>
      <p className="mb-3 text-sm text-gray-600">Ask for wrong information to be corrected, or for your account to be closed. Closing deactivates your sign-in; your medical and billing records are kept for as long as the clinic must keep them.</p>
      <ErrorMsg>{msg}</ErrorMsg>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label" htmlFor="rk">Request</label>
          <select id="rk" className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="correction">{label.correction}</option><option value="closure">{label.closure}</option></select></div>
        <div><label className="label" htmlFor="rd">Details</label><textarea id="rd" required minLength={5} maxLength={1000} rows={3} className="input" value={detail} onChange={(e) => setDetail(e.target.value)} placeholder={kind === 'correction' ? 'What is wrong, and what should it say?' : 'Anything the clinic should know'} /></div>
        <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Send request'}</button>
      </form>
      {data.length > 0 && (
        <ul className="mt-4 divide-y divide-gray-100 text-sm">{data.map((q) => (
          <li key={q.id} className="py-2"><p><span className="font-medium">{label[q.kind]}</span> · <span className="capitalize">{q.status}</span> · {String(q.created_at).slice(0, 10)}</p>
            <p className="text-gray-600">{q.detail}</p>{q.admin_note && <p className="text-gray-700">Clinic: {q.admin_note}</p>}</li>))}</ul>
      )}
    </section>
  )
}
