import { useState } from 'react'
import { post } from '../api.js'
import { useFetch, Loading, ErrorMsg, Modal, fmtDate } from '../ui.jsx'

const LABEL = { correction: 'Correct information', closure: 'Close account' }

// Patient requests: data corrections and account closures.
export function RequestsAdmin({ onChange }) {
  const [status, setStatus] = useState('open')
  const { data, error, loading, reload } = useFetch(`/admin/requests${status ? `?status=${status}` : ''}`)
  const [target, setTarget] = useState(null)
  return (
    <section className="card">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="rs">Show</label>
          <select id="rs" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Open</option><option value="done">Done</option><option value="declined">Declined</option><option value="">All</option>
          </select></div>
      </div>
      <p className="mb-3 text-sm text-gray-600">Closing an account switches off the patient's sign-in at once. Medical and billing records are kept, because the clinic may have to retain them.</p>
      {error ? <Loading error={error} retry={reload} /> : loading && !data ? <Loading /> : data.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No requests here.</p> : (
        <ul>{data.map((q) => (
          <li key={q.id} className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 py-3 last:border-0">
            <div className="min-w-0">
              <p className="font-semibold">{LABEL[q.kind]} <span className="font-normal text-gray-500">· {q.patient_name} · {q.patient_email} · {fmtDate(String(q.created_at).slice(0, 10))}</span></p>
              <p className="text-sm whitespace-pre-wrap text-gray-700">{q.detail}</p>
              {q.admin_note && <p className="text-sm text-gray-500">Reply: {q.admin_note}</p>}
            </div>
            {q.status === 'open' ? <button className="btn" onClick={() => setTarget(q)}>Respond</button>
              : <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${q.status === 'done' ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>{q.status}</span>}
          </li>))}</ul>
      )}
      {target && <Respond q={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); reload(); onChange?.() }} />}
    </section>
  )
}

function Respond({ q, onClose, onDone }) {
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (decision) => {
    setErr(''); setBusy(true)
    try { await post(`/admin/requests/${q.id}/resolve`, { decision, note }); onDone() } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return (
    <Modal title={`${LABEL[q.kind]} — ${q.patient_name}`} onClose={onClose}>
      <p className="mb-3 text-sm whitespace-pre-wrap text-gray-700">{q.detail}</p>
      {q.kind === 'closure' && <p className="mb-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">Marking this done will sign the patient out and block sign-in. Records stay in the system. You can reactivate the account later from the Patients tab.</p>}
      {q.kind === 'correction' && <p className="mb-3 rounded-md bg-gray-50 p-3 text-sm text-gray-700">Make the correction first (for example with the patient at the desk or in the relevant screen), then mark it done. Corrections to finalized medical records need the treating doctor.</p>}
      <div><label className="label" htmlFor="rn">Note to the patient{' '}<span className="font-normal text-gray-500">(required if declining)</span></label><textarea id="rn" rows={3} maxLength={500} className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="mt-3"><ErrorMsg>{err}</ErrorMsg></div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>Close</button>
        <button className="btn-danger" disabled={busy || !note.trim()} onClick={() => go('declined')}>Decline</button>
        <button className="btn" disabled={busy} onClick={() => go('done')}>{q.kind === 'closure' ? 'Close the account' : 'Mark done'}</button>
      </div>
    </Modal>
  )
}
