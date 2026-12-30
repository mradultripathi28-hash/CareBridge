import { useState } from 'react'
import { put } from '../api.js'
import { useFetch, Loading, ErrorMsg, inr } from '../ui.jsx'
import ListingFields from './ListingFields.jsx'

// Where the application stands; while it is not approved the doctor can correct it here.
export default function DoctorListing({ listing, onSaved }) {
  const { data: deps, error, loading, reload } = useFetch('/departments')
  const [f, setF] = useState(() => ({ ...listing, experience_years: listing.experience_years ?? '', fee: listing.fee ?? '' }))
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (loading || error) return <Loading error={error} retry={reload} />

  if (listing.approval === 'approved') {
    const dep = deps.find((d) => d.id === listing.department_id)?.name
    return (
      <section className="card space-y-1 text-sm">
        <h2 className="font-semibold text-brand-dark">{listing.active ? 'You are listed. Patients can find and book you.' : 'Your listing is switched off by the clinic.'}</h2>
        <p className="text-gray-600">{listing.speciality} · {dep} · {inr(listing.fee)}{listing.qualification ? ` · ${listing.qualification}` : ''}</p>
        <p className="text-gray-600">Edit your bio and experience under Account. Ask the clinic to change the department or fee.</p>
      </section>
    )
  }
  const save = async (e) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true)
    try { await put('/doctor/listing', f); setMsg('Sent to the clinic for approval.'); onSaved() }
    catch (ex) { setErr(ex.message) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={save} className="card space-y-4">
      <h2 className="font-semibold text-brand-dark">Your listing application</h2>
      <ListingFields f={f} setF={setF} departments={deps} />
      <ErrorMsg>{err}</ErrorMsg>
      {msg && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">{msg}</p>}
      <button className="btn" disabled={busy}>{busy ? 'Saving…' : listing.approval === 'rejected' ? 'Resubmit for approval' : 'Save changes'}</button>
    </form>
  )
}
