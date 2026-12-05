import { useState } from 'react'
import { download, post } from '../api.js'
import { useFetch, Loading, ErrorMsg, fmtDate, inr } from '../ui.jsx'
import { printPrescription, printReceipt } from '../print.js'

export function Records() {
  const { data, error, loading, reload } = useFetch('/records/mine')
  const [msg, setMsg] = useState('')
  if (loading || error) return <Loading error={error} retry={reload} />
  if (!data.length) return <p className="card text-center text-sm text-gray-500">No medical records yet. They appear here after your doctor completes a consultation.</p>
  return (
    <div className="space-y-4">
      <ErrorMsg>{msg}</ErrorMsg>
      {data.map((c) => (
        <article key={c.id} className="card">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h3 className="font-semibold text-brand-dark">{c.diagnosis}</h3>
              <p className="text-sm text-gray-600">{c.doctor_name} · {c.department} · {fmtDate(c.date)}</p></div>
            <button className="btn-ghost" onClick={() => printPrescription(c) || setMsg('Allow pop-ups to print the prescription.')}>Print / save prescription</button>
          </div>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {c.symptoms && <div><dt className="font-medium text-gray-500">Symptoms</dt><dd>{c.symptoms}</dd></div>}
            {c.notes && <div><dt className="font-medium text-gray-500">Doctor's notes</dt><dd>{c.notes}</dd></div>}
            {c.treatment_plan && <div><dt className="font-medium text-gray-500">Treatment plan</dt><dd>{c.treatment_plan}</dd></div>}
            {c.follow_up_date && <div><dt className="font-medium text-gray-500">Follow-up</dt><dd>{fmtDate(c.follow_up_date)}</dd></div>}
          </dl>
          {c.prescriptions.length > 0 && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-3">Medicine</th><th className="pr-3">Dosage</th><th className="pr-3">Frequency</th><th className="pr-3">Duration</th><th>Instructions</th></tr></thead>
                <tbody>{c.prescriptions.map((p, i) => <tr key={i} className="border-b border-gray-100"><td className="py-1 pr-3 font-medium">{p.medicine}</td><td className="pr-3">{p.dosage}</td><td className="pr-3">{p.frequency}</td><td className="pr-3">{p.duration}</td><td>{p.instructions}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {c.labs.length > 0 && <p className="mt-3 text-xs text-gray-500">Lab tests: {c.labs.map((l) => `${l.test_name} (${l.status})`).join(', ')} — see the Lab reports tab.</p>}
        </article>
      ))}
    </div>
  )
}

export function Labs() {
  const { data, error, loading, reload } = useFetch('/lab/mine')
  const [msg, setMsg] = useState('')
  if (loading || error) return <Loading error={error} retry={reload} />
  if (!data.length) return <p className="card text-center text-sm text-gray-500">No lab tests requested.</p>
  return (
    <section className="card">
      <ErrorMsg>{msg}</ErrorMsg>
      <ul>
        {data.map((l) => (
          <li key={l.id} className="border-b border-gray-100 py-3 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="font-semibold">{l.test_name}</p><p className="text-sm text-gray-500">Requested by {l.doctor_name} · {fmtDate(l.created_at.slice(0, 10))}</p></div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${l.status === 'completed' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>{l.status === 'completed' ? 'Report ready' : 'Awaiting result'}</span>
            </div>
            {l.result_text && <p className="mt-2 rounded-lg bg-gray-50 p-3 text-sm whitespace-pre-wrap">{l.result_text}</p>}
            {l.has_file && <button className="btn-ghost mt-2" onClick={() => download(`/lab/${l.id}/file`, l.file_name).catch((e) => setMsg(e.message))}>Download {l.file_name}</button>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Billing() {
  const { data, error, loading, reload } = useFetch('/billing/mine')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(null)
  if (loading || error) return <Loading error={error} retry={reload} />
  if (!data.length) return <p className="card text-center text-sm text-gray-500">No invoices yet. They appear after a completed consultation.</p>
  const pay = async (inv) => {
    setMsg(''); setBusy(inv.id)
    try { await post(`/billing/${inv.id}/pay`); reload() } catch (e) { setMsg(e.message); reload() } finally { setBusy(null) }
  }
  const claim = async (inv) => {
    setMsg(''); setBusy(inv.id)
    try { await post('/insurance/claims', { invoiceId: inv.id }); reload() } catch (e) { setMsg(e.message) } finally { setBusy(null) }
  }
  return (
    <div className="space-y-4">
      <ErrorMsg>{msg}</ErrorMsg>
      {data.map((inv) => (
        <article key={inv.id} className="card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h3 className="font-semibold">{inv.number}{inv.kind === 'pharmacy' && <span className="ml-2 rounded-full bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-800">Pharmacy</span>}</h3><p className="text-sm text-gray-500">{inv.doctor_name} · visit {fmtDate(inv.visit_date)}</p></div>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${inv.status === 'paid' ? 'bg-green-100 text-green-800' : inv.status === 'void' ? 'bg-gray-200 text-gray-600' : 'bg-amber-100 text-amber-800'}`}>{inv.status}</span>
          </div>
          <table className="my-3 w-full text-sm"><tbody>
            {inv.items.map((i) => <tr key={i.id} className="border-b border-gray-100"><td className="py-1">{i.description}</td><td className="text-right">{inr(i.amount)}</td></tr>)}
            <tr className="font-bold"><td className="pt-2">Total</td><td className="pt-2 text-right">{inr(inv.total)}</td></tr>
            {inv.insurance_approved > 0 && <tr className="text-green-700"><td>Covered by insurance</td><td className="text-right">− {inr(inv.insurance_approved)}</td></tr>}
            {inv.insurance_approved > 0 && <tr className="font-bold"><td>You pay</td><td className="text-right">{inr(inv.payable)}</td></tr>}
          </tbody></table>
          {inv.claim_status === 'submitted' && <p className="mb-2 text-sm text-amber-700">Insurance claim under review. Payment opens once it is decided.</p>}
          {inv.claim_status === 'rejected' && inv.status === 'unpaid' && <p className="mb-2 text-sm text-red-700">Your last claim was rejected. You can pay now or submit a new claim.</p>}
          <div className="flex flex-wrap items-center gap-2">
            {inv.status === 'unpaid' && inv.payable > 0 && inv.claim_status !== 'submitted' && <button className="btn" disabled={busy === inv.id} onClick={() => pay(inv)}>{busy === inv.id ? 'Processing…' : `Pay ${inr(inv.payable)} online`}</button>}
            {inv.status === 'unpaid' && inv.payable === 0 && <span className="text-sm text-green-700">Fully covered by insurance; the clinic will settle this invoice.</span>}
            {inv.status === 'unpaid' && inv.payable > 0 && !['submitted', 'approved'].includes(inv.claim_status) && <button className="btn-ghost" disabled={busy === inv.id} onClick={() => claim(inv)}>Claim insurance</button>}
            {inv.status === 'unpaid' && <span className="text-xs text-gray-500">Test-mode gateway: no real money moves.</span>}
            {inv.payment && <span className="text-sm text-green-700">Paid {inv.payment.date} · {inv.payment.method} · {inv.payment.txn_id}</span>}
            <button className="btn-ghost ml-auto" onClick={() => printReceipt(inv) || setMsg('Allow pop-ups to print.')}>{inv.status === 'paid' ? 'Receipt' : 'Invoice'}</button>
          </div>
        </article>
      ))}
    </div>
  )
}
