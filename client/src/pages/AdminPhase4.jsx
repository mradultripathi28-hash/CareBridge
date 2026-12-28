import { Icon } from '../icons.jsx'
import { useState } from 'react'
import { Shell, useTab } from '../Shell.jsx'
import { get, patch, post } from '../api.js'
import { useFetch, Loading, ErrorMsg } from '../ui.jsx'
import { LabQueue, LabSummary } from './AdminPhase2.jsx'
import { ChangePassword, NotificationPrefs } from './InsuranceProfile.jsx'
import { Pharmacy, PharmacySummary } from './AdminPhase3.jsx'

const ROLE_LABEL = { lab: 'Lab technician', pharmacist: 'Pharmacist', receptionist: 'Receptionist' }

export function StaffAdmin() {
  const { data, error, loading, reload } = useFetch('/admin/staff')
  const [f, setF] = useState({ name: '', email: '', role: 'lab' })
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    try { await post('/admin/staff', f); setMsg(`Invitation sent to ${f.email}. They choose their own password.`); setF({ name: '', email: '', role: f.role }); reload() }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  const toggle = async (u) => { setErr(''); try { await patch(`/admin/staff/${u.id}`, { active: !u.active }); reload() } catch (ex) { setErr(ex.message) } }
  const resetMfa = async (u) => {
    if (!window.confirm(`Remove two-step sign-in for ${u.name}? Use this only if they lost their phone and recovery codes. They will be told.`)) return
    setErr(''); setMsg('')
    try { await post(`/admin/users/${u.id}/mfa-reset`, {}); setMsg(`Two-step sign-in removed for ${u.name}.`) } catch (ex) { setErr(ex.message) }
  }
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section className="card lg:col-span-1">
        <h2 className="mb-3 font-semibold text-brand">Invite staff</h2>
        <form onSubmit={add} className="space-y-3">
          <ErrorMsg>{err}</ErrorMsg>
          {msg && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800" role="status">{msg}</p>}
          <div><label className="label" htmlFor="sn">Full name</label><input id="sn" required className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label className="label" htmlFor="se">Email</label><input id="se" type="email" required className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div><label className="label" htmlFor="sr">Role</label>
            <select id="sr" className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option value="lab">Lab technician</option><option value="pharmacist">Pharmacist</option><option value="receptionist">Receptionist</option>
            </select></div>
          <button className="btn w-full" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
        </form>
      </section>
      <section className="card lg:col-span-2">
        <h2 className="mb-3 font-semibold text-brand">Staff accounts</h2>
        {error || (loading && !data) ? <Loading error={error} retry={reload} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No staff accounts yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">Name</th><th className="pr-3">Email</th><th className="pr-3">Role</th><th className="pr-3">Status</th><th /></tr></thead>
              <tbody>{data.map((u) => (
                <tr key={u.id} className="border-b border-gray-100">
                  <td className="py-2 pr-3">{u.name}</td><td className="pr-3">{u.email}</td><td className="pr-3">{ROLE_LABEL[u.role]}</td>
                  <td className="pr-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${u.active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'}`}>{u.active ? 'active' : 'deactivated'}</span></td>
                  <td className="space-x-2 text-right"><button className="btn-ghost" onClick={() => resetMfa(u)}>Reset two-step</button><button className="btn-ghost" onClick={() => toggle(u)}>{u.active ? 'Deactivate' : 'Reactivate'}</button></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

function ChainCheck() {
  const [res, setRes] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const run = async () => {
    setBusy(true); setErr('')
    try { setRes(await get('/admin/audit/verify')) } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="mb-4 rounded-lg border border-gray-200 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-ghost" disabled={busy} onClick={run}>{busy ? 'Checking…' : 'Check log integrity'}</button>
        <span className="text-gray-500">Detects entries that were edited or removed from the middle of the log.</span>
      </div>
      <ErrorMsg>{err}</ErrorMsg>
      {res && (
        <div role="status" className="mt-2">
          {res.ok
            ? <p className="font-medium text-green-700">No tampering found in {res.checked} chained entries{res.unchained ? ` (${res.unchained} older entries pre-date the chain and are not covered)` : ''}.</p>
            : <><p className="font-semibold text-red-700">Integrity problem: {res.problemCount} issue{res.problemCount === 1 ? '' : 's'} found.</p>
                <ul className="list-disc pl-5 text-red-800">{res.problems.slice(0, 10).map((p, i) => <li key={i}>Entry #{p.seq}: {p.problem}</li>)}</ul></>}
          {res.head && <p className="mt-1 break-all text-xs text-gray-500">Latest entry #{res.head.seq} · {res.head.hash}. Keep a copy of this outside the system to also detect removal of the newest entries.</p>}
        </div>
      )}
    </div>
  )
}

export function AuditLog() {
  const [flt, setFlt] = useState({ action: '', user: '', from: '', to: '' })
  const [before, setBefore] = useState(null)
  const qs = new URLSearchParams({ limit: '50', ...Object.fromEntries(Object.entries(flt).filter(([, v]) => v)), ...(before ? { before } : {}) }).toString()
  const { data, error, loading, reload } = useFetch(`/admin/audit?${qs}`)
  const set = (k) => (e) => { setBefore(null); setFlt({ ...flt, [k]: e.target.value }) }
  return (
    <section className="card">
      <h2 className="mb-1 font-semibold text-brand">Audit log</h2>
      <p className="mb-4 text-sm text-gray-500">Who signed in, opened clinical records, downloaded files, and changed accounts. Read-only.</p>
      <ChainCheck />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><label className="label" htmlFor="af">Action</label>
          <select id="af" className="input" value={flt.action} onChange={set('action')}><option value="">All</option>{(data?.actions ?? []).map((a) => <option key={a}>{a}</option>)}</select></div>
        <div><label className="label" htmlFor="au">User</label><input id="au" className="input" placeholder="Name or email" value={flt.user} onChange={set('user')} /></div>
        <div><label className="label" htmlFor="ad1">From</label><input id="ad1" type="date" className="input" value={flt.from} onChange={set('from')} /></div>
        <div><label className="label" htmlFor="ad2">To</label><input id="ad2" type="date" className="input" value={flt.to} onChange={set('to')} /></div>
      </div>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.rows.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No matching entries.</p> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-gray-500"><th className="py-2 pr-3">When</th><th className="pr-3">User</th><th className="pr-3">Action</th><th className="pr-3">Target</th><th className="pr-3">IP</th><th>Request</th></tr></thead>
              <tbody>{data.rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-100">
                  <td className="whitespace-nowrap py-2 pr-3">{new Date(r.created_at).toLocaleString()}</td>
                  <td className="pr-3">{r.user_name ?? '—'}{r.user_role && <span className="ml-1 text-xs text-gray-500">({r.user_role})</span>}</td>
                  <td className="pr-3 font-medium">{r.action}</td><td className="pr-3">{r.entity}{r.entity_id ? ` #${r.entity_id}` : ''}</td><td className="pr-3 font-mono text-xs">{r.ip ?? '—'}</td><td className="font-mono text-xs" title={r.request_id ?? ''}>{r.request_id ? r.request_id.slice(0, 8) : '—'}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-between">
            <button className="btn-ghost" disabled={!before} onClick={() => setBefore(null)}>Newest</button>
            <button className="btn-ghost" disabled={!data.next} onClick={() => setBefore(data.next)}>Older <Icon name="arrow" className="ml-1 size-4" /></button>
          </div>
        </>
      )}
    </section>
  )
}

const workNav = (label, icon) => [['Main menu', [['work', label, icon]]], ['Settings', [['account', 'Account', 'user']]]]

export function LabDashboard() {
  const [tab, setTab] = useTab(['work', 'account'])
  return (
    <Shell groups={workNav('Work list', 'flask')} tab={tab} onTab={setTab} title={tab === 'work' ? 'Lab dashboard' : 'Account'}>
      {tab === 'work' ? <><LabSummary /><LabQueue /></> : <><NotificationPrefs /><ChangePassword /></>}
    </Shell>
  )
}

export function PharmacyDashboard() {
  const [tab, setTab] = useTab(['work', 'account'])
  return (
    <Shell groups={workNav('Pharmacy', 'pill')} tab={tab} onTab={setTab} title={tab === 'work' ? 'Pharmacy dashboard' : 'Account'}>
      {tab === 'work' ? <><PharmacySummary /><Pharmacy /></> : <><NotificationPrefs /><ChangePassword /></>}
    </Shell>
  )
}
