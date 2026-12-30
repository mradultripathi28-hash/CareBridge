// The details of a doctor's listing, shared by the sign-up page and the dashboard (for corrections).
export const emptyListing = { department_id: '', speciality: '', qualification: '', registration_number: '', registration_council: '', experience_years: '', fee: '', bio: '', video_enabled: false }

export default function ListingFields({ f, setF, departments }) {
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const input = (k, label, props) => (
    <div><label className="label" htmlFor={`l-${k}`}>{label}</label><input id={`l-${k}`} required className="input" value={f[k]} onChange={set(k)} {...props} /></div>
  )
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="l-dep">Department</label>
          <select id="l-dep" required className="input" value={f.department_id} onChange={set('department_id')}>
            <option value="">Select…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></div>
        {input('speciality', 'Speciality', { maxLength: 100, placeholder: 'e.g. Cardiologist' })}
        {input('qualification', 'Qualification', { maxLength: 100, placeholder: 'e.g. MBBS, MD' })}
        {input('experience_years', 'Years of experience', { type: 'number', min: 0, max: 70 })}
        {input('registration_number', 'Medical registration number', { maxLength: 40 })}
        {input('registration_council', 'Medical council', { maxLength: 100, placeholder: 'e.g. Delhi Medical Council' })}
        {input('fee', 'Consultation fee (₹)', { type: 'number', min: 0, max: 100000 })}
      </div>
      <div><label className="label" htmlFor="l-bio">About you (shown to patients)</label><textarea id="l-bio" rows={3} maxLength={1000} className="input" value={f.bio} onChange={set('bio')} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" role="switch" className="switch" checked={f.video_enabled} onChange={set('video_enabled')} />I offer video consultations</label>
    </>
  )
}
