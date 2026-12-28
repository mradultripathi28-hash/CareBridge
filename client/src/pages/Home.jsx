import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useFetch, Loading, Tabs } from '../ui.jsx'
import { Icon } from '../icons.jsx'

// Palette from the reference: ink #101820, slate #354B60, steel #7394AC, mist #B8D0DE, cloud #F0F5F7.
const solid = 'inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold transition'
const tile = 'rounded-[1.75rem] border border-[#dbe6ec] bg-white p-6 shadow-[0_1px_2px_rgba(16,24,32,0.04)] sm:p-8'
const eyebrow = 'text-xs font-semibold tracking-[0.18em] text-[#4d6d86] uppercase'
const h2 = 'text-3xl font-semibold tracking-[-0.03em] text-balance text-[#101820] sm:text-5xl'

// A picture of the patient dashboard with sample content.
function Preview() {
  const nav = [['grid', 'Dashboard'], ['calendar', 'Appointments'], ['file', 'Medical records'], ['flask', 'Lab reports'], ['money', 'Billing']]
  return (
    <figure className="relative mx-auto mt-14 max-w-4xl">
      <div className="overflow-hidden rounded-t-3xl border border-b-0 border-white/25 bg-white/10 p-2 pb-0 backdrop-blur-xl" aria-hidden="true">
        <div className="flex gap-1.5 px-2 py-2"><span className="size-2.5 rounded-full bg-white/40" /><span className="size-2.5 rounded-full bg-white/40" /><span className="size-2.5 rounded-full bg-white/40" /></div>
        <div className="flex overflow-hidden rounded-t-2xl bg-[#F0F5F7] text-left text-[#101820]">
          <div className="hidden w-44 shrink-0 border-r border-[#dbe6ec] bg-white p-3 sm:block">
            {nav.map(([icon, label], i) => (
              <p key={label} className={`mb-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium ${i === 0 ? 'bg-[#101820] text-white' : 'text-[#354B60]'}`}><Icon name={icon} className="size-3.5 shrink-0" />{label}</p>
            ))}
          </div>
          <div className="min-w-0 flex-1 space-y-3 p-4 sm:p-5">
            <p className="text-base font-semibold tracking-tight">Good morning, Priya</p>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {[['Upcoming', '2'], ['Lab reports', '1'], ['To pay', '₹0']].map(([l, v]) => (
                <div key={l} className="rounded-xl bg-white p-3"><p className="truncate text-[11px] text-[#4d6d86]">{l}</p><p className="text-xl font-semibold">{v}</p></div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-white p-3">
              <div className="min-w-0"><p className="truncate text-xs font-semibold">Next: Cardiology consultation</p><p className="text-[11px] text-[#4d6d86]">Tue, 10:00 AM</p></div>
              <span className="rounded-full bg-green-100 px-2.5 py-1 text-[10px] font-semibold text-green-800">Confirmed</span>
            </div>
            <div className="flex h-24 items-end gap-1.5 rounded-xl bg-white p-3 sm:gap-2">
              {[35, 55, 40, 70, 50, 85, 62, 78, 58, 92, 74, 88].map((h, i) => <span key={i} className="flex-1 rounded-t bg-gradient-to-t from-[#354B60] to-[#7394AC]" style={{ height: `${h}%` }} />)}
            </div>
          </div>
        </div>
      </div>
      <figcaption className="sr-only">Illustration of the patient dashboard with sample data.</figcaption>
    </figure>
  )
}

const ROLES = [
  ['patient', 'Patients', 'user', 'Book, follow up and keep everything about your care in one account.', ['Book, reschedule or cancel a visit', 'Prescriptions, records and lab results', 'Invoices and insurance claim status', 'Reminders in your notifications']],
  ['doctor', 'Doctors', 'steth', 'A clear day, with the patient’s history beside the consultation.', ['Day and seven-day schedule', 'Consultation notes, vitals and prescriptions', 'Allergy check while prescribing', 'Availability, time off and follow-ups']],
  ['receptionist', 'Reception', 'list', 'Keep the front desk moving without opening medical records.', ['Check patients in and give queue tokens', 'Walk-in and phone bookings', 'Register new patients', 'Take payments at the counter']],
  ['admin', 'Administrators', 'chart', 'See what needs attention and run the hospital from one screen.', ['Appointments, patients and staff', 'Billing, payments and insurance claims', 'Reports and monthly statistics', 'Audit log of sensitive actions']],
  ['lab', 'Laboratory', 'flask', 'A work list that moves each test from requested to reported.', ['Requests sent by doctors', 'Overdue work flagged', 'Results filed to the patient record', 'Daily summary']],
  ['pharmacist', 'Pharmacy', 'pill', 'Dispense from the prescription and keep stock honest.', ['Prescriptions waiting to be dispensed', 'Stock levels with reorder warnings', 'Allergy information at hand', 'Dispensing history']],
]

const FAQ = [
  ['How do I book an appointment?', 'Create a patient account, choose a department and a doctor, then pick one of the free time slots.'],
  ['Can I change or cancel a booking?', 'Yes. Open Appointments in your dashboard to reschedule or cancel an upcoming visit.'],
  ['Are video consultations available?', 'With doctors who have turned them on. A join button appears on the confirmed appointment.'],
  ['How is my account protected?', 'Each role sees only what it needs, and you can switch on two-step sign-in with an authenticator app.'],
]

export default function Home() {
  const deps = useFetch('/departments')
  const docs = useFetch('/doctors')
  const [role, setRole] = useState('patient')
  const [, label, icon, summary, points] = ROLES.find((r) => r[0] === role)

  return (
    <div className="space-y-24 sm:space-y-32">
      <section className="rise relative overflow-hidden rounded-[2.5rem] bg-[#101820] px-4 pt-16 text-center text-white sm:px-10 sm:pt-24">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(55%_75%_at_0%_45%,rgba(184,208,222,0.55),transparent_70%),radial-gradient(70%_60%_at_65%_100%,rgba(115,148,172,0.55),transparent_70%),linear-gradient(120deg,#354B60_0%,#101820_60%)]" />
        <div className="relative">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-medium backdrop-blur"><span className="size-1.5 rounded-full bg-[#B8D0DE]" />Healthcare management software</p>
          <h1 className="mx-auto mt-7 max-w-3xl text-[2.6rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance sm:text-7xl">
            Every part of care, <span className="bg-gradient-to-r from-white via-[#B8D0DE] to-[#7fa3bd] bg-clip-text text-transparent">working as one.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-balance text-base text-[#dbe8ef] sm:text-lg">Appointments, medical records, lab, pharmacy, billing and insurance, connected for patients and the people who look after them.</p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link to="/book" className={`${solid} bg-white text-[#101820] hover:bg-[#F0F5F7]`}>Book an appointment <Icon name="arrow" /></Link>
            <Link to="/login" className={`${solid} border border-white/30 bg-white/10 backdrop-blur hover:bg-white/20`}>Staff sign in</Link>
          </div>
          <Preview />
        </div>
      </section>

      <section aria-label="Modules" className="!mt-8">
        <ul className="flex flex-wrap justify-center gap-x-10 gap-y-3 text-sm font-medium text-[#4d6d86]">
          {[['calendar', 'Scheduling'], ['file', 'Records'], ['flask', 'Laboratory'], ['pill', 'Pharmacy'], ['money', 'Billing'], ['shield', 'Insurance']].map(([i, l]) => (
            <li key={l} className="flex flex-wrap items-center gap-2"><Icon name={i} />{l}</li>
          ))}
        </ul>
      </section>

      <section>
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <p className={eyebrow}>One platform</p>
          <h2 className={`${h2} mt-3`}>Built around the visit, not the paperwork.</h2>
        </div>
        <div className="grid gap-4 lg:grid-cols-6">
          <article className={`${tile} lg:col-span-4`}>
            <h3 className="text-xl font-semibold tracking-tight text-[#101820]">Booking that reflects real availability</h3>
            <p className="mt-2 max-w-md text-sm text-[#4b5b69]">Patients see the fee and only the times that are free. A slot disappears as soon as it is taken.</p>
            <div className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-hidden="true">
              {['9:00', '9:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30'].map((t, i) => (
                <span key={t} className={`rounded-xl py-2.5 text-center text-sm font-medium ${i === 2 ? 'bg-[#101820] text-white' : i === 1 || i === 5 ? 'bg-[#F0F5F7] text-[#8a9aa8] line-through' : 'border border-[#dbe6ec] text-[#354B60]'}`}>{t}</span>
              ))}
            </div>
          </article>
          <article className={`${tile} !border-0 !bg-gradient-to-br from-[#354B60] to-[#101820] text-white lg:col-span-2`}>
            <span className="grid size-12 place-items-center rounded-2xl bg-white/15"><Icon name="shield" className="size-6" /></span>
            <h3 className="mt-6 text-xl font-semibold tracking-tight">Access by role</h3>
            <p className="mt-2 text-sm text-[#dbe8ef]">Staff see what their job needs. Two-step sign-in adds a second lock, and sensitive actions are logged.</p>
          </article>
          <article className={`${tile} lg:col-span-2`}>
            <p className="text-6xl font-semibold tracking-[-0.05em] text-[#101820]">{deps.data?.length ?? '–'}</p>
            <p className="mt-2 text-sm text-[#4b5b69]">departments open for booking</p>
            <p className="mt-6 text-6xl font-semibold tracking-[-0.05em] text-[#101820]">{docs.data?.length ?? '–'}</p>
            <p className="mt-2 text-sm text-[#4b5b69]">{docs.data?.length === 1 ? 'doctor' : 'doctors'} taking appointments</p>
          </article>
          <article className={`${tile} !bg-gradient-to-br from-white to-[#dce9f0] lg:col-span-4`}>
            <h3 className="text-xl font-semibold tracking-tight text-[#101820]">One record that follows the patient</h3>
            <p className="mt-2 max-w-md text-sm text-[#4b5b69]">The consultation, the prescription, the test result and the bill stay linked to the same visit.</p>
            <ol className="mt-6 grid gap-2 sm:grid-cols-4">
              {[['steth', 'Consultation'], ['pill', 'Prescription'], ['flask', 'Lab result'], ['money', 'Invoice']].map(([i, l]) => (
                <li key={l} className="flex items-center gap-2 rounded-2xl bg-white p-3 text-sm font-medium text-[#101820] shadow-sm"><span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#F0F5F7] text-[#354B60]"><Icon name={i} /></span>{l}</li>
              ))}
            </ol>
          </article>
        </div>
      </section>

      <section>
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <p className={eyebrow}>Five workspaces</p>
          <h2 className={`${h2} mt-3`}>Everyone gets their own view.</h2>
        </div>
        <div className="flex justify-center"><Tabs label="Roles" value={role} onChange={setRole} tabs={ROLES.map((r) => [r[0], r[1]])} /></div>
        <div key={role} role="tabpanel" aria-label={label} className={`${tile} rise mt-6 grid gap-8 lg:grid-cols-2 lg:items-center`}>
          <div>
            <span className="grid size-14 place-items-center rounded-2xl bg-[#101820] text-white"><Icon name={icon} className="size-7" /></span>
            <h3 className="mt-5 text-2xl font-semibold tracking-tight text-[#101820]">{label}</h3>
            <p className="mt-2 max-w-sm text-[#4b5b69]">{summary}</p>
          </div>
          <ul className="space-y-2">
            {points.map((p) => <li key={p} className="flex items-center gap-3 rounded-2xl bg-[#F0F5F7] px-4 py-3 text-sm font-medium text-[#101820]"><Icon name="check" className="size-4 shrink-0 text-[#354B60]" />{p}</li>)}
          </ul>
        </div>
      </section>

      <section>
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><p className={eyebrow}>Departments</p><h2 className={`${h2} mt-3`}>Find the right care.</h2></div>
          <Link to="/doctors" className={`${solid} border border-[#cbd9e2] bg-white text-[#101820] hover:border-[#101820]`}>Meet our doctors <Icon name="arrow" /></Link>
        </div>
        {deps.loading || deps.error ? <Loading error={deps.error} retry={deps.reload} /> : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {deps.data.map((d) => (
              <Link key={d.id} to={`/doctors?department=${d.id}`} className="group rounded-[1.75rem] border border-[#dbe6ec] bg-white p-6 transition duration-300 hover:-translate-y-1 hover:border-[#101820] hover:bg-[#101820]">
                <span className="flex items-center justify-between"><span className="grid size-11 place-items-center rounded-2xl bg-[#F0F5F7] text-[#354B60]"><Icon name="steth" className="size-5" /></span><span className="text-[#7394AC] group-hover:text-white"><Icon name="out" /></span></span>
                <span className="mt-6 block text-lg font-semibold tracking-tight text-[#101820] group-hover:text-white">{d.name}</span>
                <span className="mt-1 block text-sm text-[#4b5b69] group-hover:text-[#B8D0DE]">{d.description}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="mx-auto max-w-3xl">
        <h2 className={`${h2} mb-8 text-center`}>Good to know.</h2>
        <div className="space-y-3">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group rounded-2xl border border-[#dbe6ec] bg-white px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-[#101820]">{q}<span aria-hidden="true" className="text-xl text-[#7394AC] transition group-open:rotate-45">+</span></summary>
              <p className="mt-3 text-sm text-[#4b5b69]">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="relative overflow-hidden rounded-[2.5rem] bg-[#101820] px-6 py-16 text-center text-white sm:py-24">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_90%_at_50%_120%,rgba(184,208,222,0.6),transparent_70%)]" />
        <div className="relative">
          <h2 className="mx-auto max-w-xl text-3xl font-semibold tracking-[-0.035em] text-balance sm:text-5xl">Your next visit can start here.</h2>
          <Link to="/register" className={`${solid} mt-8 bg-white text-[#101820] hover:bg-[#F0F5F7]`}>Create your account <Icon name="arrow" /></Link>
        </div>
      </section>
    </div>
  )
}
