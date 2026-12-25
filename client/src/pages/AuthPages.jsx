import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { post } from '../api.js'
import { useAuth, homeFor } from '../auth.jsx'
import { ErrorMsg } from '../ui.jsx'

function Shell({ title, children, footer }) {
  return (
    <div className="mx-auto max-w-md">
      <div className="card">
        <h1 className="mb-5 text-2xl font-bold text-brand-dark">{title}</h1>
        {children}
      </div>
      <p className="mt-4 text-center text-sm text-gray-600">{footer}</p>
    </div>
  )
}

// Decorative stethoscope on a round stand.
function Stethoscope() {
  return (
    <svg viewBox="0 0 280 250" className="mx-auto w-full max-w-72" aria-hidden="true">
      <path d="M20 170v34c0 22 54 40 120 40s120-18 120-40v-34z" fill="#646cc0" />
      <ellipse cx="140" cy="170" rx="120" ry="40" fill="#c9d0f8" />
      <ellipse cx="146" cy="176" rx="62" ry="9" fill="#aab3ea" />
      <g fill="none" stroke="#2b2f52" strokeWidth="9" strokeLinecap="round">
        <path d="M86 24c-12 4-14 16-12 34 3 30 14 46 36 46s33-16 36-46c2-18 0-30-12-34" />
        <path d="M110 104v30c0 22 14 34 30 30s18-24 30-44c8-13 18-18 28-16" />
      </g>
      <g fill="#2b2f52"><rect x="80" y="14" width="14" height="18" rx="6" /><rect x="126" y="14" width="14" height="18" rx="6" /></g>
      <circle cx="204" cy="126" r="27" fill="#2b2f52" /><circle cx="204" cy="126" r="15" fill="#3b5bd9" /><circle cx="204" cy="126" r="6" fill="#1b1f3f" />
    </svg>
  )
}

const line = 'w-full border-b border-gray-200 bg-transparent px-1 py-2.5 text-sm text-gray-900 outline-none placeholder:text-gray-500 focus:border-[#5661b8]'
const serif = { fontFamily: '"Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif' }

const submitBtn = 'w-full rounded-lg bg-[#5661b8] py-2.5 text-sm font-bold tracking-wide text-white transition hover:bg-[#474fa0] disabled:opacity-50'

function PasswordInput({ label = 'Password', ...props }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label className="sr-only" htmlFor="password">{label}</label>
      <div className="relative">
        <input id="password" type={show ? 'text' : 'password'} required placeholder={label} className={`${line} pr-10`} {...props} />
        <button type="button" className="absolute top-1/2 right-1 -translate-y-1/2 p-1 text-gray-500" aria-label="Show password" aria-pressed={show} onClick={() => setShow(!show)}>
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" /><circle cx="12" cy="12" r="2.5" />{!show && <path d="M4 20L20 4" />}
          </svg>
        </button>
      </div>
    </div>
  )
}

function AuthCard({ page, heading, tagline, footer, children }) {
  return (
    <div className="rounded-3xl bg-[#b4b9ce] px-3 py-6 sm:px-8">
      <h1 className="mb-5 text-center text-4xl text-white drop-shadow-md" style={serif}>{page}</h1>
      <div className="mx-auto grid max-w-3xl overflow-hidden rounded-3xl bg-[#bcc4f2] shadow-xl md:grid-cols-[2fr_3fr]">
        <div className="hidden flex-col justify-between gap-6 p-6 md:flex">
          <span className="grid size-10 place-items-center rounded-full bg-white text-xl font-bold text-[#5661b8]" aria-hidden="true">+</span>
          <p className="text-lg leading-relaxed text-[#232a5c]" style={serif}>{tagline}</p>
          <Stethoscope />
        </div>
        <div className="flex flex-col justify-center rounded-3xl bg-white px-6 py-10 sm:px-12">
          <h2 className="mb-4 text-lg font-bold tracking-wide text-gray-900">{heading}</h2>
          {children}
          <p className="mt-3 text-sm text-gray-500">{footer}</p>
        </div>
      </div>
    </div>
  )
}

const tagline = 'At CareBridge your appointments, records and care stay together in one place.'

export function Login() {
  const { user, login, loginMfa } = useAuth()
  const nav = useNavigate()
  const from = useLocation().state?.from
  const [f, setF] = useState({ email: '', password: '' })
  const [mfa, setMfa] = useState(null) // { token } while waiting for the second step
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={homeFor(user.role)} replace />
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const u = await login(f.email, f.password)
      if (u.mfaToken) { setMfa(u.mfaToken); return }
      nav(u.mfa?.required && !u.mfa.enabled ? '/security' : from ?? homeFor(u.role), { replace: true })
    } catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  const submitCode = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      const u = await loginMfa(mfa, useRecovery ? { recoveryCode: code } : { code })
      nav(from ?? homeFor(u.role), { replace: true })
    } catch (ex) { setErr(ex.message); if (/expired/i.test(ex.message)) { setMfa(null); setCode('') } } finally { setBusy(false) }
  }
  if (mfa) return (
    <AuthCard page="Sign in" heading="Two-step sign-in" tagline={tagline}
      footer={<button className="font-semibold text-brand" onClick={() => { setMfa(null); setCode(''); setErr('') }}>Back to sign in</button>}>
      <form onSubmit={submitCode} className="space-y-4">
        <ErrorMsg>{err}</ErrorMsg>
        <div><label className="label" htmlFor="code">{useRecovery ? 'Recovery code' : 'Code from your authenticator app'}</label>
          <input id="code" required autoFocus autoComplete="one-time-code" inputMode={useRecovery ? 'text' : 'numeric'} className={line} value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <button className={submitBtn} disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
        <p className="text-center text-sm"><button type="button" className="text-brand" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setErr('') }}>{useRecovery ? 'Use my authenticator app' : 'Lost your phone? Use a recovery code'}</button></p>
      </form>
    </AuthCard>
  )
  return (
    <AuthCard page="Sign in" heading="Welcome back" tagline={tagline}
      footer={<>New patient? <Link className="font-semibold text-brand" to="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorMsg>{err}</ErrorMsg>
        <div><label className="sr-only" htmlFor="email">Email</label><input id="email" type="email" required autoComplete="username" placeholder="Email" className={line} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <PasswordInput autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <p className="text-right text-sm"><Link className="text-brand" to="/forgot-password">Forgot your password?</Link></p>
        <button className={submitBtn} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </AuthCard>
  )
}

export function Register() {
  const { user, register } = useAuth()
  const nav = useNavigate()
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', consent: false })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={homeFor(user.role)} replace />
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await register(f); nav('/patient', { replace: true }) }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <AuthCard page="Sign up" heading="Create Account" tagline={tagline}
      footer={<>Already have an account? <Link className="font-semibold text-brand" to="/login">Log in</Link></>}>
          <form onSubmit={submit} className="space-y-3">
            <ErrorMsg>{err}</ErrorMsg>
            <div><label className="sr-only" htmlFor="name">Full name</label><input id="name" required autoComplete="name" placeholder="Full Name" className={line} value={f.name} onChange={set('name')} /></div>
            <div><label className="sr-only" htmlFor="email">Email</label><input id="email" type="email" required autoComplete="username" placeholder="Email" className={line} value={f.email} onChange={set('email')} /></div>
            <div><label className="sr-only" htmlFor="phone">Phone (optional)</label><input id="phone" type="tel" autoComplete="tel" placeholder="Phone (optional)" className={line} value={f.phone} onChange={set('phone')} /></div>
            <div>
              <PasswordInput minLength={8} autoComplete="new-password" aria-describedby="pwhint" value={f.password} onChange={set('password')} />
              <p id="pwhint" className="mt-1 text-xs text-gray-500">At least 8 characters, with a letter and a number.</p>
            </div>
            <label className="flex items-start gap-2 pt-2 text-xs text-gray-600"><input type="checkbox" required className="mt-0.5" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
              <span>I have read the <Link className="font-semibold text-brand underline" to="/privacy" target="_blank">privacy notice</Link> and agree to CareBridge processing my personal and health data to provide care, billing and appointment services.</span></label>
            <button className={submitBtn} disabled={busy}>{busy ? 'Creating…' : 'Create Account'}</button>
          </form>
    </AuthCard>
  )
}

export function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [done, setDone] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { setDone((await post('/auth/forgot-password', { email })).message) }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <Shell title="Reset your password" footer={<Link className="font-semibold text-brand" to="/login">Back to sign in</Link>}>
      {done ? <p className="rounded-md bg-green-50 p-3 text-sm text-green-800" role="status">{done} The link works for 30 minutes.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorMsg>{err}</ErrorMsg>
          <div><label className="label" htmlFor="email">Email</label>
            <input id="email" type="email" required autoComplete="username" className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <button className="btn w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
    </Shell>
  )
}

export function ResetPassword() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [pw, setPw] = useState('')
  const [done, setDone] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await post('/auth/reset-password', { token, password: pw }); setDone(true) }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <Shell title="Choose a new password" footer={<Link className="font-semibold text-brand" to="/login">Back to sign in</Link>}>
      {done ? <p className="rounded-md bg-green-50 p-3 text-sm text-green-800" role="status">Password updated. You can sign in now.</p> : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorMsg>{err}</ErrorMsg>
          <div><label className="label" htmlFor="npw">New password</label>
            <input id="npw" type="password" required minLength={8} autoComplete="new-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} />
            <p className="mt-1 text-xs text-gray-500">At least 8 characters, with a letter and a number.</p></div>
          <button className="btn w-full" disabled={busy || !token}>{busy ? 'Saving…' : 'Update password'}</button>
        </form>
      )}
    </Shell>
  )
}
