import { useState } from 'react'
import { post, download } from '../api.js'
import { useFetch, Loading, ErrorMsg, inr } from '../ui.jsx'

const LABEL = { submitted: 'Claim submitted', document_added: 'Document added', approved: 'Approved', partially_approved: 'Partly approved', rejected: 'Rejected', settlement_received: 'Insurer payment recorded' }
const DOT = { approved: 'bg-green-500', partially_approved: 'bg-green-500', rejected: 'bg-red-500', settlement_received: 'bg-blue-500' }
const toB64 = (file) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = fail; r.readAsDataURL(file) })

// Timeline and documents of one claim. Patients may add documents while the claim is under review.
export function ClaimDetail({ claim, canUpload, onChanged }) {
  const tl = useFetch(`/insurance/claims/${claim.id}/timeline`)
  const docs = useFetch(`/insurance/claims/${claim.id}/documents`)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const upload = async (e) => {
    const file = e.target.files?.[0]; e.target.value = ''
    if (!file) return
    setMsg(''); setBusy(true)
    try {
      await post(`/insurance/claims/${claim.id}/documents`, { file: { name: file.name, type: file.type, data: await toB64(file) } })
      docs.reload(); tl.reload(); onChanged?.()
    } catch (ex) { setMsg(ex.message) } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 grid gap-4 rounded-lg bg-gray-50 p-3 text-sm md:grid-cols-2">
      <div>
        <h4 className="mb-2 font-semibold">Timeline</h4>
        {tl.loading || tl.error ? <Loading error={tl.error} retry={tl.reload} /> : (
          <ol className="space-y-2">
            {tl.data.events.map((ev) => (
              <li key={ev.id} className="flex flex-wrap gap-2">
                <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[ev.event] ?? 'bg-gray-400'}`} aria-hidden="true" />
                <span><b>{LABEL[ev.event] ?? ev.event}</b>{ev.amount != null && ` · ${inr(ev.amount)}`}
                  <span className="block text-xs text-gray-500">{String(ev.created_at).slice(0, 16).replace('T', ' ')} · {ev.actor}{ev.detail ? ` · ${ev.detail}` : ''}</span></span>
              </li>))}
          </ol>)}
      </div>
      <div>
        <h4 className="mb-2 font-semibold">Documents</h4>
        {docs.loading || docs.error ? <Loading error={docs.error} retry={docs.reload} /> : docs.data.length === 0 ? <p className="text-gray-500">None attached.</p> : (
          <ul className="space-y-1">{docs.data.map((d) => (
            <li key={d.id}><button className="text-brand underline" onClick={() => download(`/insurance/claims/${claim.id}/documents/${d.id}`, d.file_name).catch((ex) => setMsg(ex.message))}>{d.file_name}</button> <span className="text-xs text-gray-500">{Math.ceil(d.size / 1024)} KB</span></li>))}</ul>)}
        <ErrorMsg>{msg}</ErrorMsg>
        {canUpload && claim.status === 'submitted' && (
          <label className="btn-ghost mt-3 inline-block cursor-pointer">{busy ? 'Uploading…' : 'Add a document'}
            <input type="file" className="sr-only" accept="application/pdf,image/png,image/jpeg" disabled={busy} onChange={upload} /></label>)}
        {canUpload && claim.status === 'submitted' && <p className="mt-1 text-xs text-gray-500">PDF, PNG or JPEG, up to 1.5 MB, 5 files.</p>}
      </div>
    </div>
  )
}
