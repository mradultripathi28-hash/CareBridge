import { Link } from 'react-router-dom'
import { useFetch, Loading } from '../ui.jsx'
import { Icon } from '../icons.jsx'

function Arrow({ to, dark, children }) {
  return (
    <Link to={to} className={`inline-flex items-center gap-3 rounded-full py-2 pr-2 pl-5 text-sm font-semibold transition ${dark ? 'bg-[#222933] text-white hover:bg-black' : 'bg-white text-[#222933] hover:bg-gray-100'}`}>
      {children}
      <span className={`grid size-7 place-items-center rounded-full ${dark ? 'bg-white/15' : 'bg-[#222933] text-white'}`} aria-hidden="true">↗</span>
    </Link>
  )
}

const glass = 'rounded-2xl border border-white/60 bg-white/75 px-4 py-3 text-[#1d2633] shadow-lg backdrop-blur-md'

function Chip({ icon, title, text, className }) {
  return (
    <div className={`${glass} flex items-center gap-3 ${className}`}>
      <span className="grid size-9 place-items-center rounded-full bg-[#1d5fe0] text-white"><Icon name={icon} /></span>
      <span><span className="block text-sm font-bold">{title}</span><span className="block text-xs text-gray-600">{text}</span></span>
    </div>
  )
}

// A drawing of the booking screen, listing the clinic's real departments.
function Phone({ departments }) {
  return (
    <div className="relative mx-auto min-h-80 w-52 rounded-[2.25rem] border-8 border-[#222933] bg-white p-3 shadow-2xl" aria-hidden="true">
      <div className="mx-auto mb-3 h-1.5 w-16 rounded-full bg-gray-200" />
      <p className="text-xs font-bold text-gray-900">Book a visit</p>
      <p className="mb-2 text-[10px] text-gray-500">Choose a department</p>
      <div className="space-y-1.5">
        {departments.slice(0, 4).map((d, i) => (
          <div key={d.id} className={`flex items-center gap-2 rounded-xl px-2.5 py-2 text-[11px] font-semibold ${i === 0 ? 'bg-[#1d5fe0] text-white' : 'bg-[#f1f4f9] text-gray-700'}`}>
            <Icon name="steth" className="size-3.5 shrink-0" /><span className="truncate">{d.name}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-full bg-[#222933] py-2 text-center text-[11px] font-semibold text-white">Continue</div>
    </div>
  )
}

// The fanned cards either side of the booking card: icon, title, text, colours, tilt (large screens only).
const FEATURES = [
  ['file', 'Medical records', 'Visits, prescriptions and allergies', 'from-[#dbeafe] to-[#93b4ea]', 'lg:-rotate-12 lg:translate-y-10'],
  ['message', 'Video consults', 'With doctors who offer them', 'from-[#e9e4ff] to-[#b5a8ee]', 'lg:-rotate-6 lg:translate-y-2'],
  null,
  ['flask', 'Lab reports', 'Results in your dashboard', 'from-[#d9f3ee] to-[#8fd0c3]', 'lg:rotate-6 lg:translate-y-2'],
  ['money', 'Bills and insurance', 'Invoices and claim status', 'from-[#ffe9dc] to-[#f2b69a]', 'lg:rotate-12 lg:translate-y-10'],
]

function Fan() {
  return (
    <ul className="mt-10 grid grid-cols-2 gap-4 lg:flex lg:items-start lg:justify-center lg:pb-10">
      {FEATURES.map((f) => f ? (
        <li key={f[1]} className={`flex min-h-44 flex-col justify-between gap-3 rounded-3xl bg-gradient-to-br p-3 text-left lg:h-48 lg:w-44 ${f[3]} ${f[4]}`}>
          <span className="grid size-12 place-items-center rounded-2xl bg-white/70 text-[#1d2633]"><Icon name={f[0]} className="size-6" /></span>
          <span className={glass}><span className="block text-sm font-bold">{f[1]}</span><span className="block text-xs text-gray-600">{f[2]}</span></span>
        </li>
      ) : (
        <li key="booking" className="relative order-first col-span-2 pt-4 lg:order-none lg:w-64">
          <span className="absolute top-0 left-1/2 z-10 grid size-9 -translate-x-1/2 place-items-center rounded-full border-4 border-white bg-[#1d5fe0] font-bold text-white" aria-hidden="true">✓</span>
          <div className="grid h-44 place-items-center rounded-3xl bg-gradient-to-br from-white to-[#cfdcf2] text-[#1d5fe0]"><Icon name="calendar" className="size-20" /></div>
          <div className="mt-2 rounded-3xl bg-gradient-to-br from-[#2f6fe4] to-[#1247bd] p-5 text-left text-white">
            <p className="font-bold">Online booking</p>
            <p className="mt-1 text-sm text-white/90">Pick a doctor, see the fee up front and reserve a time that is actually free.</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function Home() {
  const deps = useFetch('/departments')
  return (
    <div className="space-y-16">
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#1f4f9e] via-[#3f75c0] to-[#b9d4f4] px-6 py-12 sm:px-12 lg:grid lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-8 lg:py-16">
        <div className="text-white">
          <p className="mb-4 text-sm font-medium text-white/90">For patients</p>
          <h1 className="text-4xl leading-[1.05] font-bold tracking-tight text-balance sm:text-6xl">Your care, booked and kept in one place.</h1>
          <p className="mt-5 max-w-md">Choose a department, pick your doctor and reserve a live time slot. Your records, reports and bills stay together afterwards.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Arrow to="/book" dark>Book an appointment</Arrow>
            <Arrow to="/doctors">Meet our doctors</Arrow>
          </div>
        </div>
        <div className="relative mt-10 lg:mt-0">
          <span className="absolute top-1/2 left-1/2 size-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/20" aria-hidden="true" />
          <Phone departments={deps.data ?? []} />
          <Chip icon="clock" title="Live slots" text="Booked times disappear" className="absolute -top-10 left-0 max-sm:hidden" />
          <Chip icon="shield" title="Two-step sign-in" text="Extra lock if you want it" className="absolute right-0 -bottom-8 max-sm:hidden" />
        </div>
      </section>

      <section className="text-center">
        <h2 className="text-4xl leading-tight font-bold tracking-tight text-[#222933] sm:text-5xl">Less waiting.<br />More care.</h2>
        <p className="mx-auto mt-4 max-w-md text-sm text-gray-600">Everything around a visit, from the first booking to the final bill, in <span className="font-semibold text-[#1d5fe0]">one patient account</span>.</p>
        <Fan />
      </section>

      <section>
        <h2 className="mb-5 text-center text-3xl font-bold tracking-tight text-[#222933]">Departments</h2>
        {deps.loading || deps.error ? <Loading error={deps.error} retry={deps.reload} /> : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {deps.data.map((d) => (
              <Link key={d.id} to={`/doctors?department=${d.id}`} className="group flex items-start gap-4 rounded-3xl bg-white p-5 transition hover:shadow-lg">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#e8f0fe] text-[#1d5fe0]"><Icon name="steth" className="size-5" /></span>
                <span className="flex-1"><span className="block font-bold text-[#222933]">{d.name}</span><span className="mt-1 block text-sm text-gray-600">{d.description}</span></span>
                <span className="text-gray-400 group-hover:text-[#1d5fe0]" aria-hidden="true">↗</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-[2rem] bg-[#222933] px-6 py-12 text-white sm:px-12">
        <h2 className="text-3xl font-bold tracking-tight">Three steps to your visit</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {[['Choose', 'Pick a department and a doctor, and see their fee up front.'],
            ['Reserve', 'Select from live availability. Booked slots disappear instantly.'],
            ['Visit', 'Track status from pending to completed in your dashboard.']].map(([t, d], i) => (
            <li key={t} className="rounded-3xl bg-white/10 p-5"><span className="text-4xl font-bold text-[#8db6ff]">{i + 1}</span><h3 className="mt-2 font-bold">{t}</h3><p className="mt-1 text-sm text-white/80">{d}</p></li>
          ))}
        </ol>
        <div className="mt-8"><Arrow to="/register">Create your account</Arrow></div>
      </section>
    </div>
  )
}
