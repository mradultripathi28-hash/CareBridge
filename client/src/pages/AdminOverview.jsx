import { useState } from 'react'
import { useFetch, Loading, StatusBadge, fmtDate, fmtTime, inr } from '../ui.jsx'
import { Icon } from '../icons.jsx'

const SERIES = [['completed', 'Completed', '#1c5f99'], ['upcoming', 'Upcoming', '#3a95cc'], ['cancelled', 'Cancelled', '#c4702f']]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

function Spark({ values, color }) {
  const max = Math.max(1, ...values)
  return (
    <svg viewBox="0 0 70 32" className="h-8 w-[70px]" aria-hidden="true">
      {values.map((v, i) => { const h = Math.max(2, (v / max) * 30); return <rect key={i} x={i * 10 + 1} y={32 - h} width="6" height={h} rx="2" fill={color} opacity={v ? 1 : 0.25} /> })}
    </svg>
  )
}

function StatCard({ label, icon, tone, data, format = (n) => n, note, onClick }) {
  const up = data.change >= 0
  return (
    <button onClick={onClick} className="card text-left transition hover:shadow-md">
      <span className="flex items-start justify-between gap-2">
        <span className="grid size-10 place-items-center rounded-full text-white" style={{ background: tone }}><Icon name={icon} className="size-5" /></span>
        <span className="text-right">
          {data.change !== null && <span className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${up ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}><Icon name={up ? 'up' : 'down'} className="mr-1 inline size-3" /><span className="sr-only">{up ? 'up' : 'down'} </span>{Math.abs(data.change)}%</span>}
          <span className="mt-1 block text-xs text-gray-500">{note}</span>
        </span>
      </span>
      <span className="mt-3 flex items-end justify-between gap-2">
        <span><span className="block text-sm text-gray-500">{label}</span><span className="block text-2xl font-bold text-gray-900">{format(data.total)}</span></span>
        <Spark values={data.series} color={tone} />
      </span>
    </button>
  )
}

// Stacked bars: one column per month, segments by outcome, 2px gaps between segments.
function MonthlyChart({ data }) {
  const [span, setSpan] = useState(12)
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState(null)
  const rows = data.slice(-span)
  const peak = Math.max(...rows.map((r) => r.completed + r.upcoming + r.cancelled))
  const max = Math.max(4, Math.ceil(peak / 4) * 4)
  return (
    <section className="card" aria-label="Appointment statistics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-gray-900">Appointment statistics</h2>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" aria-pressed={table} onClick={() => setTable(!table)}>{table ? 'Chart' : 'Table'}</button>
          <select className="input w-auto" aria-label="Period" value={span} onChange={(e) => setSpan(Number(e.target.value))}><option value={6}>6 months</option><option value={12}>12 months</option></select>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {SERIES.map(([k, label, color]) => (
          <div key={k} className="rounded-lg bg-gray-50 px-3 py-2">
            <p className="flex items-center gap-1.5 text-xs text-gray-600"><span className="size-2 rounded-full" style={{ background: color }} />{label}</p>
            <p className="text-lg font-bold text-gray-900">{rows.reduce((n, r) => n + r[k], 0)}</p>
          </div>
        ))}
      </div>
      {table ? (
        <table className="mt-3 w-full text-sm">
          <thead><tr className="border-b text-left text-gray-500"><th className="py-1">Month</th>{SERIES.map(([k, l]) => <th key={k} className="text-right">{l}</th>)}</tr></thead>
          <tbody>{rows.map((r) => <tr key={r.month} className="border-b border-gray-100"><td className="py-1">{monthName(r.month)}</td>{SERIES.map(([k]) => <td key={k} className="text-right tabular-nums">{r[k]}</td>)}</tr>)}</tbody>
        </table>
      ) : (
        <div className="mt-4 flex gap-2">
          <div className="flex h-52 flex-col justify-between pb-5 text-right text-xs text-gray-400" aria-hidden="true">{[4, 3, 2, 1, 0].map((i) => <span key={i}>{(max / 4) * i}</span>)}</div>
          <div className="flex h-52 min-w-0 flex-1 gap-1 sm:gap-2">
            {rows.map((r, i) => {
              const total = r.completed + r.upcoming + r.cancelled
              return (
                <div key={r.month} tabIndex={0} className="relative flex min-w-0 flex-1 flex-col items-center" aria-label={`${monthName(r.month)}: ${SERIES.map(([k, l]) => `${r[k]} ${l.toLowerCase()}`).join(', ')}`}
                  onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                  <div className="flex w-full flex-1 flex-col-reverse items-center gap-0.5 border-b border-gray-200">
                    {SERIES.filter(([k]) => r[k]).map(([k, , color], j, list) => <div key={k} className={`w-full max-w-6 ${j === list.length - 1 ? 'rounded-t' : ''}`} style={{ height: `${(r[k] / max) * 100}%`, background: color }} />)}
                  </div>
                  <span className="mt-1 h-4 text-[10px] text-gray-500">{MONTHS[Number(r.month.slice(5)) - 1]}</span>
                  {hover === i && (
                    <div role="tooltip" className={`pointer-events-none absolute bottom-full z-10 w-36 rounded-lg border border-gray-200 bg-white p-2 text-xs shadow-lg ${i > rows.length / 2 ? 'right-0' : 'left-0'}`}>
                      <p className="font-semibold">{monthName(r.month)} · {total}</p>
                      {SERIES.map(([k, l, color]) => <p key={k} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: color }} />{l}<span className="ml-auto tabular-nums">{r[k]}</span></p>)}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
      {!table && peak === 0 && <p className="mt-1 text-center text-sm text-gray-500">No appointments in this period yet.</p>}
    </section>
  )
}

function Calendar({ month, today, counts, day, onDay, onMonth }) {
  const [y, m] = month.split('-').map(Number)
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const move = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); onMonth(d.toISOString().slice(0, 7)) }
  return (
    <div>
      <div className="flex items-center justify-between">
        <button className="btn-ghost" aria-label="Previous month" onClick={() => move(-1)}><Icon name="left" /></button>
        <p className="font-semibold">{monthName(month)}</p>
        <button className="btn-ghost" aria-label="Next month" onClick={() => move(1)}><Icon name="right" /></button>
      </div>
      <div className="mt-2 grid grid-cols-7 gap-y-1 text-center text-sm">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <span key={d} className="text-xs font-semibold text-gray-500">{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
        {Array.from({ length }, (_, i) => {
          const d = `${month}-${String(i + 1).padStart(2, '0')}`
          const n = counts[d] ?? 0
          return (
            <button key={d} onClick={() => onDay(d)} aria-pressed={d === day} aria-label={`${fmtDate(d)}: ${n} appointment${n === 1 ? '' : 's'}`}
              className={`relative mx-auto grid size-8 place-items-center rounded-lg ${d === day ? 'bg-brand text-white' : d === today ? 'bg-brand-soft font-semibold text-brand' : 'hover:bg-gray-100'}`}>
              {i + 1}
              {n > 0 && <span className={`absolute bottom-0.5 size-1 rounded-full ${d === day ? 'bg-white' : 'bg-brand'}`} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DayList({ day, onAll }) {
  const { data, error, loading, reload } = useFetch(`/admin/appointments?date=${day}`)
  if (error || (loading && !data)) return <Loading error={error} retry={reload} />
  const list = [...data].reverse()
  return (
    <div className="mt-4 space-y-2">
      <p className="text-xs text-gray-500">{fmtDate(day)}</p>
      {list.length === 0 && <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-500">No appointments.</p>}
      {list.slice(0, 3).map((a) => (
        <div key={a.id} className="rounded-lg bg-brand-soft p-3">
          <div className="flex items-start justify-between gap-2"><p className="truncate text-sm font-semibold">{a.patient_name}</p><StatusBadge status={a.status} /></div>
          <p className="flex items-center gap-1.5 text-xs text-gray-600"><Icon name="clock" className="size-3.5" />{fmtTime(a.start_time)} · {a.doctor_name}</p>
        </div>
      ))}
      <button className="btn-ghost w-full" onClick={onAll}>View all appointments{list.length > 3 ? ` (${list.length - 3} more today)` : ''}</button>
    </div>
  )
}

export function AdminOverview({ go, att }) {
  const [month, setMonth] = useState(null)
  const [period, setPeriod] = useState('week')
  const [day, setDay] = useState(null)
  const { data, error, loading, reload } = useFetch(`/admin/dashboard?period=${period}${month ? `&month=${month}` : ''}`)
  if (error || (loading && !data)) return <Loading error={error} retry={reload} />
  const { cards: c } = data
  const items = att ? [
    ['requests', att.requests, 'patient requests to answer'],
    ['appointments', att.appointments_pending, 'appointments awaiting confirmation'],
    ['claims', att.claims_waiting, 'insurance claims awaiting a decision'],
    ['lab', att.lab_waiting, `lab requests waiting${att.lab_overdue ? ` (${att.lab_overdue} overdue)` : ''}`],
    ['pharmacy', att.prescriptions_waiting, 'prescriptions to dispense'],
    ['pharmacy', att.low_stock, 'medicines at or below reorder level'],
    ['billing', att.unpaid_invoices, `unpaid invoices (${inr(att.unpaid_amount)} due)`],
  ].filter(([, n]) => n > 0) : []

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Doctors" icon="steth" tone="#101820" data={c.doctors} note={`${c.doctors.recent} added in 7 days`} onClick={() => go('doctors')} />
        <StatCard label="Patients" icon="users" tone="#354b60" data={c.patients} note={`${c.patients.recent} new in 7 days`} onClick={() => go('patients')} />
        <StatCard label="Appointments" icon="calendar" tone="#4a6d88" data={c.appointments} note="last 7 days" onClick={() => go('appointments')} />
        <StatCard label="Payments received" icon="money" tone="#1c5f99" data={c.revenue} format={inr} note="last 7 days" onClick={() => go('billing')} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <MonthlyChart data={data.monthly} />
          <section className="card" aria-label="Popular doctors">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold text-gray-900">Popular doctors</h2>
              <select className="input w-auto" aria-label="Bookings made in" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="week">This week</option><option value="month">Last 30 days</option></select>
            </div>
            {data.popular.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No bookings in this period.</p> : (
              <ul className="mt-3 grid gap-3 sm:grid-cols-3">{data.popular.map((d) => (
                <li key={d.id} className="rounded-xl border border-gray-200 p-3">
                  <div className="flex items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand">{d.name.replace(/^Dr\.?\s*/i, '').slice(0, 1)}</span>
                    <div className="min-w-0"><p className="truncate text-sm font-semibold">{d.name}</p><p className="truncate text-xs text-gray-500">{d.speciality || d.department}</p></div></div>
                  <p className="mt-2 text-sm"><span className="font-bold">{d.bookings}</span> booking{d.bookings === 1 ? '' : 's'}</p>
                </li>))}</ul>
            )}
          </section>
        </div>
        <div className="space-y-5">
          <section className="card" aria-label="Appointment calendar">
            <h2 className="mb-3 font-semibold text-gray-900">Appointments</h2>
            <Calendar month={data.month} today={data.today} counts={data.calendar} day={day ?? data.today} onDay={setDay} onMonth={setMonth} />
            <DayList day={day ?? data.today} onAll={() => go('appointments')} />
          </section>
          <section className="card" aria-label="Needs attention">
            <h2 className="mb-2 font-semibold text-gray-900">Needs attention</h2>
            {!att ? <p className="text-sm text-gray-500">Loading…</p> : items.length === 0 ? <p className="text-sm text-green-700">Nothing is waiting.</p> : (
              <ul className="space-y-2">{items.map(([tab, n, text]) => (
                <li key={text}><button className="flex w-full items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 text-left text-sm hover:bg-gray-50" onClick={() => go(tab)}>
                  <span className="min-w-8 rounded-full bg-brand-soft px-2 py-0.5 text-center font-bold text-brand-dark">{n}</span><span>{text}</span></button></li>))}</ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
