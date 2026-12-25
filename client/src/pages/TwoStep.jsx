import { useState } from 'react'
import { get, post, setToken } from '../api.js'
import { useFetch, Loading, ErrorMsg } from '../ui.jsx'

// Two-step sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 1Password, ...).
export function TwoStep() {
  const { data, error, loading, reload } = useFetch('/auth/mfa')
  const [step, setStep] = useState('idle') // idle | password | scan | codes | off
  const [pw, setPw] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState(null)
  const [codes, setCodes] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn) => { setErr(''); setBusy(true); try { await fn() } catch (e) { setErr(e.message) } finally { setBusy(false) } }
  if (loading || error) return <Loading error={error} retry={reload} />

  const start = (e) => { e.preventDefault(); run(async () => { setSetup(await post('/auth/mfa/setup', { password: pw })); setStep('scan'); setCode('') }) }
  const enable = (e) => { e.preventDefault(); run(async () => { const r = await post('/auth/mfa/enable', { code }); setToken(r.token); setCodes(r.recoveryCodes); setStep('codes'); setPw(''); setCode(''); reload() }) }
  const turnOff = (e) => { e.preventDefault(); run(async () => { await post('/auth/mfa/disable', { password: pw, code }); setStep('idle'); setPw(''); setCode(''); reload() }) }
  const regen = (e) => { e.preventDefault(); run(async () => { const r = await post('/auth/mfa/recovery-codes', { password: pw, code }); setCodes(r.recoveryCodes); setStep('codes'); setPw(''); setCode(''); reload() }) }

  return (
    <section className="card" aria-label="Two-step sign-in">
      <h2 className="mb-1 text-lg font-semibold text-brand-dark">Two-step sign-in</h2>
      <p className="mb-3 text-sm text-gray-600">After your password, you also enter a 6-digit code from an authenticator app on your phone. This protects the account even if the password leaks.
        {data.required && <strong> Your role requires it.</strong>}</p>
      <ErrorMsg>{err}</ErrorMsg>

      {step === 'codes' && codes && (
        <div className="space-y-3">
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Save these recovery codes somewhere safe (a password manager or paper). Each works once if you lose your phone. <strong>They are shown only now.</strong></p>
          <ul className="grid grid-cols-2 gap-1 rounded-md bg-gray-50 p-3 font-mono text-sm sm:grid-cols-5">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>Copy</button>
            <button className="btn" onClick={() => { setCodes(null); setStep('idle') }}>I have saved them</button>
          </div>
        </div>
      )}

      {step === 'idle' && !data.enabled && <button className="btn" onClick={() => setStep('password')}>Turn on</button>}
      {step === 'idle' && data.enabled && (
        <div className="space-y-2">
          <p className="text-sm text-green-800">On. {data.recoveryCodesLeft} recovery code{data.recoveryCodesLeft === 1 ? '' : 's'} left{data.recoveryCodesLeft <= 2 ? ' (make new ones soon)' : ''}.</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => setStep('regen')}>New recovery codes</button>
            {!data.required && <button className="btn-danger" onClick={() => setStep('off')}>Turn off</button>}
          </div>
        </div>
      )}

      {step === 'password' && (
        <form onSubmit={start} className="max-w-sm space-y-3">
          <div><label className="label" htmlFor="mp">Your password</label><input id="mp" type="password" required autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <div className="flex flex-wrap gap-2"><button className="btn" disabled={busy}>Continue</button><button type="button" className="btn-ghost" onClick={() => setStep('idle')}>Cancel</button></div>
        </form>
      )}

      {step === 'scan' && setup && (
        <form onSubmit={enable} className="max-w-md space-y-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
            <li>Open your authenticator app and add an account with <strong>"Enter a setup key"</strong>.</li>
            <li>Type this key (spaces don't matter), time-based:</li>
          </ol>
          <p className="select-all break-all rounded-md bg-gray-50 p-3 font-mono text-base tracking-wider" aria-label="Setup key">{setup.secret.match(/.{1,4}/g).join(' ')}</p>
          <p className="text-xs text-gray-500">On a phone with the app installed you can also <a className="text-brand underline" href={setup.otpauth}>open the setup link</a>.</p>
          <div><label className="label" htmlFor="mc">Enter the 6-digit code the app shows</label>
            <input id="mc" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" maxLength={7} className="input max-w-40" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="flex flex-wrap gap-2"><button className="btn" disabled={busy}>Turn on</button><button type="button" className="btn-ghost" onClick={() => setStep('idle')}>Cancel</button></div>
        </form>
      )}

      {(step === 'off' || step === 'regen') && (
        <form onSubmit={step === 'off' ? turnOff : regen} className="max-w-sm space-y-3">
          <div><label className="label" htmlFor="mp2">Your password</label><input id="mp2" type="password" required autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <div><label className="label" htmlFor="mc2">Code from your app</label><input id="mc2" inputMode="numeric" autoComplete="one-time-code" required className="input max-w-40" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="flex flex-wrap gap-2"><button className={step === 'off' ? 'btn-danger' : 'btn'} disabled={busy}>{step === 'off' ? 'Turn off' : 'Make new codes'}</button><button type="button" className="btn-ghost" onClick={() => setStep('idle')}>Cancel</button></div>
        </form>
      )}
    </section>
  )
}
