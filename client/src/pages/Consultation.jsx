import { useEffect, useState } from 'react'
import { get, post, put } from '../api.js'
import { Modal, ErrorMsg, Loading, fmtDate, fmtTime, useFetch } from '../ui.jsx'

const blankItem = { medicine: '', dosage: '', frequency: '', duration: '', instructions: '' }

export function ConsultationModal({ appt, onClose, onDone }) {
  const [f, setF] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [info, setInfo] = useState('')
  const [lab, setLab] = useState('')
  const labs = useFetch('/lab/doctor')

  useEffect(() => {
    get(`/consultations/appointment/${appt.id}`).then((c) => setF({
      symptoms: c?.symptoms ?? appt.reason ?? '', diagnosis: c?.diagnosis ?? '', notes: c?.notes ?? '',
      treatment_plan: c?.treatment_plan ?? '', follow_up_date: c?.follow_up_date ?? '', prescriptions: c?.prescriptions ?? [],
    })).catch((e) => setErr(e.message))
  }, [appt])

  if (!f) return <Modal title="Consultation" onClose={onClose}><Loading error={err} /></Modal>

  const set = (k) => (e) => { setInfo(''); setF({ ...f, [k]: e.target.value }) }
  const setItem = (i, k, v) => { setInfo(''); setF({ ...f, prescriptions: f.prescriptions.map((p, j) => (j === i ? { ...p, [k]: v } : p)) }) }
  const payload = () => ({ ...f, follow_up_date: f.follow_up_date || null, prescriptions: f.prescriptions.filter((p) => p.medicine.trim()) })

  const save = async () => {
    setErr(''); setInfo(''); setBusy('save')
    try { await put(`/consultations/appointment/${appt.id}`, payload()); setInfo('Draft saved. The patient cannot see it until you finalize.'); return true }
    catch (e) { setErr(e.message); return false } finally { setBusy('') }
  }
  const finalize = async () => {
    if (!f.diagnosis.trim()) { setErr('Enter a diagnosis before finalizing.'); return }
    if (!window.confirm('Finalize this consultation? It will be sent to the patient, the visit marked completed and an invoice created. It cannot be edited afterwards.')) return
    if (!(await save())) return
    setBusy('fin')
    try { await post(`/consultations/appointment/${appt.id}/finalize`); onDone() }
    catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  const requestLab = async () => {
    if (!lab.trim()) return
    setErr('')
    try { await post('/lab', { appointmentId: appt.id, testName: lab }); setLab(''); labs.reload() } catch (e) { setErr(e.message) }
  }
  const mine = (labs.data ?? []).filter((l) => l.appointment_id === appt.id)

  return (
    <Modal title={`Consultation — ${appt.patient_name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-gray-500">{fmtDate(appt.date)} at {fmtTime(appt.start_time)} · {appt.code}</p>
      <div className="space-y-3">
        <div><label className="label" htmlFor="c-sym">Symptoms</label><textarea id="c-sym" rows={2} className="input" value={f.symptoms} onChange={set('symptoms')} /></div>
        <div><label className="label" htmlFor="c-dx">Diagnosis *</label><input id="c-dx" className="input" value={f.diagnosis} onChange={set('diagnosis')} /></div>
        <div><label className="label" htmlFor="c-n">Observations / notes</label><textarea id="c-n" rows={2} className="input" value={f.notes} onChange={set('notes')} /></div>
        <div><label className="label" htmlFor="c-tp">Treatment plan</label><textarea id="c-tp" rows={2} className="input" value={f.treatment_plan} onChange={set('treatment_plan')} /></div>
        <div><label className="label" htmlFor="c-fu">Follow-up date</label><input id="c-fu" type="date" className="input max-w-xs" value={f.follow_up_date} onChange={set('follow_up_date')} /></div>

        <fieldset className="rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-sm font-semibold text-brand">Prescription</legend>
          {f.prescriptions.map((p, i) => (
            <div key={i} className="mb-3 grid grid-cols-2 gap-2 border-b border-gray-100 pb-3">
              <input aria-label={`Medicine ${i + 1}`} placeholder="Medicine" className="input col-span-2" value={p.medicine} onChange={(e) => setItem(i, 'medicine', e.target.value)} />
              <input aria-label="Dosage" placeholder="Dosage (e.g. 500mg)" className="input" value={p.dosage} onChange={(e) => setItem(i, 'dosage', e.target.value)} />
              <input aria-label="Frequency" placeholder="Frequency (e.g. twice daily)" className="input" value={p.frequency} onChange={(e) => setItem(i, 'frequency', e.target.value)} />
              <input aria-label="Duration" placeholder="Duration (e.g. 5 days)" className="input" value={p.duration} onChange={(e) => setItem(i, 'duration', e.target.value)} />
              <input aria-label="Instructions" placeholder="Instructions" className="input" value={p.instructions} onChange={(e) => setItem(i, 'instructions', e.target.value)} />
              <button type="button" className="btn-danger col-span-2" onClick={() => setF({ ...f, prescriptions: f.prescriptions.filter((_, j) => j !== i) })}>Remove medicine</button>
            </div>
          ))}
          <button type="button" className="btn-ghost" disabled={f.prescriptions.length >= 20} onClick={() => setF({ ...f, prescriptions: [...f.prescriptions, { ...blankItem }] })}>+ Add medicine</button>
        </fieldset>

        <fieldset className="rounded-lg border border-gray-200 p-3">
          <legend className="px-1 text-sm font-semibold text-brand">Lab tests</legend>
          <div className="flex gap-2">
            <input aria-label="Lab test name" placeholder="e.g. Complete blood count" className="input" value={lab} onChange={(e) => setLab(e.target.value)} />
            <button type="button" className="btn-ghost whitespace-nowrap" onClick={requestLab}>Request</button>
          </div>
          {mine.length > 0 && <ul className="mt-2 text-sm">{mine.map((l) => <li key={l.id}>• {l.test_name} <span className="text-gray-500">({l.status})</span></li>)}</ul>}
        </fieldset>

        <ErrorMsg>{err}</ErrorMsg>
        {info && <p className="text-sm font-medium text-green-700">{info}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn-ghost" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save draft'}</button>
          <button className="btn" disabled={!!busy} onClick={finalize}>{busy === 'fin' ? 'Finalizing…' : 'Finalize & complete'}</button>
        </div>
      </div>
    </Modal>
  )
}

export function HistoryModal({ appt, onClose }) {
  const { data, error, loading } = useFetch(`/records/patient/${appt.patient_id}`)
  return (
    <Modal title={`History — ${appt.patient_name}`} onClose={onClose}>
      <p className="mb-3 text-xs text-gray-500">Access to patient records is logged.</p>
      {loading || error ? <Loading error={error} /> : data.length === 0 ? <p className="text-sm text-gray-500">No finalized consultations yet.</p> : (
        <ul className="space-y-3">
          {data.map((c) => (
            <li key={c.id} className="rounded-lg border border-gray-200 p-3 text-sm">
              <p className="font-semibold">{c.diagnosis} <span className="font-normal text-gray-500">· {c.doctor_name} · {fmtDate(c.date)}</span></p>
              {c.notes && <p className="text-gray-600">{c.notes}</p>}
              {c.prescriptions.length > 0 && <p className="mt-1 text-gray-600">Rx: {c.prescriptions.map((p) => `${p.medicine} ${p.dosage}`.trim()).join('; ')}</p>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
