import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth, homeFor } from '../auth.jsx'
import { useFetch, Loading, ErrorMsg } from '../ui.jsx'
import ListingFields, { emptyListing } from './ListingFields.jsx'

export default function DoctorSignup() {
  const { user, registerDoctor } = useAuth()
  const nav = useNavigate()
  const deps = useFetch('/departments')
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', consent: false, ...emptyListing })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={homeFor(user.role)} replace />
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try { await registerDoctor(f); nav('/doctor', { replace: true }) }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  const account = (k, label, props) => (
    <div><label className="label" htmlFor={`a-${k}`}>{label}</label><input id={`a-${k}`} required className="input" value={f[k]} onChange={set(k)} {...props} /></div>
  )
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-3xl font-bold text-brand-dark">List your practice on CareBridge</h1>
        <p className="mt-2 text-sm text-gray-600">Create your doctor account and listing. The clinic checks your registration details, and patients can find and book you once it is approved.</p>
      </div>
      {deps.loading || deps.error ? <Loading error={deps.error} retry={deps.reload} />
        : deps.data.length === 0 ? <p className="card text-center text-sm text-gray-600">Doctor sign-up is not open yet: the clinic has not added any departments.</p>
        : (
          <form onSubmit={submit} className="card space-y-4">
            <h2 className="font-semibold text-brand-dark">Your account</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {account('name', 'Full name', { autoComplete: 'name', maxLength: 100 })}
              {account('phone', 'Phone', { type: 'tel', autoComplete: 'tel' })}
              {account('email', 'Email', { type: 'email', autoComplete: 'username' })}
              <div>{account('password', 'Password', { type: 'password', minLength: 8, autoComplete: 'new-password', 'aria-describedby': 'dpw' })}
                <p id="dpw" className="mt-1 text-xs text-gray-500">At least 8 characters, with a letter and a number.</p></div>
            </div>
            <h2 className="pt-2 font-semibold text-brand-dark">Your listing</h2>
            <ListingFields f={f} setF={setF} departments={deps.data} />
            <label className="flex items-start gap-2 text-xs text-gray-600"><input type="checkbox" required className="mt-0.5" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
              <span>I confirm these details are true and that I am registered to practise. I have read the <Link className="font-semibold text-brand underline" to="/privacy" target="_blank">privacy notice</Link> and agree to my data being processed to run my listing and appointments.</span></label>
            <ErrorMsg>{err}</ErrorMsg>
            <button className="btn w-full" disabled={busy}>{busy ? 'Submitting…' : 'Submit for approval'}</button>
          </form>
        )}
      <p className="text-center text-sm text-gray-600">Already have an account? <Link className="font-semibold text-brand" to="/login">Sign in</Link></p>
    </div>
  )
}
