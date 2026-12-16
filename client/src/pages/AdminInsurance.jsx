import { useState } from 'react'
import { post, patch } from '../api.js'
import { useFetch, Loading, ErrorMsg, Modal, inr } from '../ui.jsx'

export function ProvidersAdmin() {
  const { data, error, loading, reload } = useFetch('/insurance/providers')
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  if (loading || error) return <Loading error={error} retry={reload} />
  const add = async (e) => { e.preventDefault(); setMsg(''); try { await post('/insurance/providers', { name }); setName(''); reload() } catch (ex) { setMsg(ex.message) } }
  const toggle = async (p) => { setMsg(''); try { await patch(`/insurance/providers/${p.id}`, { active: !p.active }); reload() } catch (ex) { setMsg(ex.message) } }
  return (
    <section className="card">
      <form onSubmit={add} className="mb-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="pn">New insurer</label><input id="pn" required maxLength={100} className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <button className="btn">Add</button>
      </form>
      <p className="mb-3 text-xs text-gray-500">Claims to every insurer are reviewed by clinic staff here. Direct connections to insurers' systems are not available.</p>
      <ErrorMsg>{msg}</ErrorMsg>
      <ul>{data.providers.map((p) => (
        <li key={p.id} className="flex items-center justify-between border-b border-gray-100 py-2 text-sm last:border-0">
          <span className={p.active ? '' : 'text-gray-400 line-through'}>{p.name} <span className="text-xs text-gray-500">· {p.policies} policies · {data.adapters.find((a) => a.id === p.adapter)?.label}</span></span>
          <button className="btn-ghost" onClick={() => toggle(p)}>{p.active ? 'Deactivate' : 'Activate'}</button>
        </li>))}
        {!data.providers.length && <li className="text-sm text-gray-500">No insurers yet. Patients can still type their insurer's name.</li>}</ul>
    </section>
  )
}

export function Reconciliation() {
  const { data, error, loading, reload } = useFetch('/insurance/reconciliation')
  if (loading || error) return <Loading error={error} retry={reload} />
  return (
    <section className="card space-y-4">
      <p className="text-sm text-gray-600">What each insurer has approved, what they have paid the clinic, and what is still due. Record payments from the claim list.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-3">Insurer</th><th className="pr-3 text-right">Claims</th><th className="pr-3 text-right">Pending</th><th className="pr-3 text-right">Approved</th><th className="pr-3 text-right">Received</th><th className="text-right">Still due</th></tr></thead>
        <tbody>{data.byProvider.map((r) => (<tr key={r.provider} className="border-b border-gray-100"><td className="py-1 pr-3">{r.provider}</td><td className="pr-3 text-right">{r.claims}</td><td className="pr-3 text-right">{r.pending}</td><td className="pr-3 text-right">{inr(r.approved)}</td><td className="pr-3 text-right">{inr(r.settled)}</td><td className="text-right font-semibold">{inr(r.outstanding)}</td></tr>))}</tbody>
      </table>{!data.byProvider.length && <p className="py-3 text-center text-gray-500">No claims yet.</p>}</div>
      {data.open.length > 0 && (<div><h3 className="mb-1 font-semibold">Oldest unpaid approvals</h3>
        <ul className="text-sm">{data.open.map((o) => (<li key={o.id} className="border-b border-gray-100 py-1">{o.invoice_number} · {o.provider} · {inr(o.outstanding)} due · {o.days} day{o.days === 1 ? '' : 's'} since approval</li>))}</ul></div>)}
    </section>
  )
}

export function SettleModal({ c, onClose, onDone }) {
  const due = c.approved_amount - c.settled_amount
  const [amount, setAmount] = useState(due)
  const [ref, setRef] = useState('')
  const [err, setErr] = useState('')
  const save = async (e) => { e.preventDefault(); setErr(''); try { await post(`/insurance/claims/${c.id}/settle`, { amount: Number(amount), reference: ref }); onDone() } catch (ex) { setErr(ex.message) } }
  return (
    <Modal title={`Insurer payment: ${c.invoice_number}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <p className="text-sm text-gray-600">{c.provider} approved {inr(c.approved_amount)}; received so far {inr(c.settled_amount)}; {inr(due)} due.</p>
        <div><label className="label" htmlFor="sa">Amount received (₹)</label><input id="sa" type="number" min="1" max={due} step="1" required className="input max-w-xs" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div><label className="label" htmlFor="sr">Payment reference (UTR / cheque no.)</label><input id="sr" required maxLength={100} className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
        <ErrorMsg>{err}</ErrorMsg>
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn">Record payment</button></div>
      </form>
    </Modal>
  )
}
