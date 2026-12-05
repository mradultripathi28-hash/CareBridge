import { Link } from 'react-router-dom'
import { useFetch, Loading } from '../ui.jsx'

export default function Home() {
  const deps = useFetch('/departments')
  return (
    <div className="space-y-10">
      <section className="rounded-2xl bg-gradient-to-br from-brand-dark to-brand px-6 py-14 text-white sm:px-12">
        <h1 className="max-w-2xl text-4xl leading-tight font-extrabold sm:text-5xl">Quality care, booked in under a minute.</h1>
        <p className="mt-4 max-w-xl text-white/85">
          Choose a department, pick your doctor, and reserve a live time slot. Manage your appointments from one secure place.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <Link to="/book" className="rounded-lg bg-white px-5 py-2.5 font-semibold text-brand-dark hover:bg-brand-soft">Book an appointment</Link>
          <Link to="/doctors" className="rounded-lg border border-white/50 px-5 py-2.5 font-semibold hover:bg-white/10">Meet our doctors</Link>
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-2xl font-bold text-brand-dark">Departments</h2>
        {deps.loading || deps.error ? <Loading error={deps.error} retry={deps.reload} /> : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {deps.data.map((d) => (
              <Link key={d.id} to={`/doctors?department=${d.id}`} className="card transition hover:border-brand hover:shadow-sm">
                <h3 className="font-semibold text-brand-dark">{d.name}</h3>
                <p className="mt-1 text-sm text-gray-600">{d.description}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {[['1. Choose', 'Pick a department and a doctor, and see their fee up front.'],
          ['2. Reserve', 'Select from live availability. Booked slots disappear instantly.'],
          ['3. Visit', 'Track status from pending to completed in your dashboard.']].map(([t, d]) => (
          <div key={t} className="card"><h3 className="font-semibold text-brand">{t}</h3><p className="mt-1 text-sm text-gray-600">{d}</p></div>
        ))}
      </section>
    </div>
  )
}
