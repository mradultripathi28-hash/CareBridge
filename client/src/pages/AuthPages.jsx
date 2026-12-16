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
    <Shell title="Two-step sign-in" footer={<button className="font-semibold text-brand" onClick={() => { setMfa(null); setCode(''); setErr('') }}>Back to sign in</button>}>
      <form onSubmit={submitCode} className="space-y-4">
        <ErrorMsg>{err}</ErrorMsg>
        <div><label className="label" htmlFor="code">{useRecovery ? 'Recovery code' : 'Code from your authenticator app'}</label>
          <input id="code" required autoFocus autoComplete="one-time-code" inputMode={useRecovery ? 'text' : 'numeric'} className="input" value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <button className="btn w-full" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
        <p className="text-center text-sm"><button type="button" className="text-brand" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setErr('') }}>{useRecovery ? 'Use my authenticator app' : 'Lost your phone? Use a recovery code'}</button></p>
      </form>
    </Shell>
  )
  return (
    <Shell title="Sign in" footer={<>New patient? <Link className="font-semibold text-brand" to="/register">Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorMsg>{err}</ErrorMsg>
        <div><label className="label" htmlFor="email">Email</label>
          <input id="email" type="email" required autoComplete="username" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div><label className="label" htmlFor="password">Password</label>
          <input id="password" type="password" required autoComplete="current-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <button className="btn w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="text-center text-sm"><Link className="text-brand" to="/forgot-password">Forgot your password?</Link></p>
      </form>
    </Shell>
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
    <Shell title="Create patient account" footer={<>Already registered? <Link className="font-semibold text-brand" to="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorMsg>{err}</ErrorMsg>
        <div><label className="label" htmlFor="name">Full name</label><input id="name" required className="input" value={f.name} onChange={set('name')} /></div>
        <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" required autoComplete="username" className="input" value={f.email} onChange={set('email')} /></div>
        <div><label className="label" htmlFor="phone">Phone (optional)</label><input id="phone" type="tel" className="input" value={f.phone} onChange={set('phone')} /></div>
        <div><label className="label" htmlFor="password">Password</label>
          <input id="password" type="password" required minLength={8} autoComplete="new-password" className="input" value={f.password} onChange={set('password')} />
          <p className="mt-1 text-xs text-gray-500">At least 8 characters, with a letter and a number.</p></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
          <span>I have read the <Link className="font-semibold text-brand underline" to="/privacy" target="_blank">privacy notice</Link> and agree to CareBridge processing my personal and health data to provide care, billing and appointment services.</span></label>
        <button className="btn w-full" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
    </Shell>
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
