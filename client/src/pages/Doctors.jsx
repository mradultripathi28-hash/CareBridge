import { Link, useSearchParams } from 'react-router-dom'
import { useFetch, Loading, inr } from '../ui.jsx'
import { useAuth } from '../auth.jsx'

export default function Doctors() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const dep = params.get('department') ?? ''
  const deps = useFetch('/departments')
  const docs = useFetch(`/doctors${dep ? `?department=${encodeURIComponent(dep)}` : ''}`)

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-brand-dark">Our Doctors</h1>
          {!user && <p className="mt-1 text-sm text-gray-600">Are you a doctor? <Link className="font-semibold text-brand" to="/register/doctor">List your practice</Link></p>}
        </div>
        <div>
          <label htmlFor="dep" className="label">Department</label>
          <select id="dep" className="input" value={dep} onChange={(e) => setParams(e.target.value ? { department: e.target.value } : {})}>
            <option value="">All departments</option>
            {deps.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
      </div>
      {docs.loading || docs.error ? <Loading error={docs.error} retry={docs.reload} />
        : docs.data.length === 0 ? <p className="card text-center text-gray-500">No doctors in this department yet.</p>
        : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {docs.data.map((d) => (
              <article key={d.id} className="card flex flex-col">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-lg font-bold text-brand" aria-hidden>
                  {d.name.replace('Dr. ', '').charAt(0)}
                </div>
                <h2 className="font-semibold">{d.name}</h2>
                <p className="text-sm text-brand">{d.speciality} · {d.department}</p>
                {d.qualification && <p className="text-xs text-gray-500">{d.qualification}</p>}
                {d.video_enabled && <p className="mt-1"><span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">Video consults</span></p>}
                <p className="mt-2 flex-1 text-sm text-gray-600">{d.bio}</p>
                <p className="mt-3 text-sm text-gray-500">{d.experience_years} yrs experience · <strong className="text-gray-800">{inr(d.fee)}</strong></p>
                <Link to={`/book?doctor=${d.id}`} className="btn mt-4">Book appointment</Link>
              </article>
            ))}
          </div>
        )}
    </div>
  )
}
