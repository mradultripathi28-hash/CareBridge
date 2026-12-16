import { useEffect, useState, useCallback } from 'react'
import { get } from './api.js'

export const fmtTime = (t) => {
  const [h, m] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const fmtDate = (d) =>
  new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
export const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const inr = (n) => '₹' + Number(n).toLocaleString('en-IN')
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

// Generic data loader: { data, error, loading, reload }
export function useFetch(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true })
  const load = useCallback(() => {
    if (!path) return
    setState((s) => ({ ...s, loading: true, error: null }))
    get(path).then((data) => setState({ data, error: null, loading: false }))
      .catch((e) => setState({ data: null, error: e.message, loading: false }))
  }, [path])
  useEffect(load, [load])
  return { ...state, reload: load }
}

const STATUS = {
  pending: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-blue-100 text-blue-800',
  'checked-in': 'bg-purple-100 text-purple-800',
  completed: 'bg-green-100 text-green-800',
  cancelled: 'bg-gray-200 text-gray-600',
}
export const StatusBadge = ({ status }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS[status]}`}>{status}</span>
)

export const ErrorMsg = ({ children }) =>
  children ? <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{children}</p> : null

export const Loading = ({ error, retry }) =>
  error ? (
    <div className="card text-center text-sm text-red-700">{error}{retry && <button className="btn-ghost ml-3" onClick={retry}>Retry</button>}</div>
  ) : <p className="py-8 text-center text-sm text-gray-500">Loading…</p>

export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  const onKey = (e) => {
    const keys = tabs.map(([k]) => k)
    const i = keys.indexOf(value)
    const to = e.key === 'ArrowRight' ? keys[(i + 1) % keys.length] : e.key === 'ArrowLeft' ? keys[(i - 1 + keys.length) % keys.length] : e.key === 'Home' ? keys[0] : e.key === 'End' ? keys[keys.length - 1] : null
    if (!to) return
    e.preventDefault(); onChange(to)
    const list = e.currentTarget
    setTimeout(() => list.querySelector('[aria-selected="true"]')?.focus(), 30)
  }
  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map(([k, l]) => (
        <button key={k} role="tab" aria-selected={value === k} tabIndex={value === k ? 0 : -1} onClick={() => onChange(k)}
          className={`rounded-lg px-4 py-2 text-sm font-semibold ${value === k ? 'bg-brand text-white' : 'bg-white text-gray-700 hover:bg-gray-100'}`}>{l}</button>
      ))}
    </div>
  )
}

export const Stat =({ label, value, hint }) => (
  <div className="card">
    <p className="text-sm text-gray-500">{label}</p>
    <p className="mt-1 text-3xl font-bold text-brand-dark">{value}</p>
    {hint && <p className="mt-1 text-xs text-gray-400">{hint}</p>}
  </div>
)

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-brand-dark">{title}</h2>
          <button className="text-2xl leading-none text-gray-400 hover:text-gray-700" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  )
}

// Date + live slot grid for one doctor.
export function SlotPicker({ doctorId, date, time, onChange }) {
  const { data: slots, error, loading } = useFetch(date ? `/doctors/${doctorId}/slots?date=${date}` : null)
  return (
    <div>
      <label className="label" htmlFor="slot-date">Date</label>
      <input id="slot-date" type="date" className="input max-w-xs" min={todayISO()} value={date}
        onChange={(e) => onChange({ date: e.target.value, time: '' })} />
      {date && (
        <div className="mt-4">
          {loading ? <p className="text-sm text-gray-500">Checking availability…</p>
            : error ? <ErrorMsg>{error}</ErrorMsg>
            : slots.length === 0 ? <p className="text-sm text-gray-500">The doctor is not available on this day. Try another date.</p>
            : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map((s) => (
                  <button key={s.time} type="button" disabled={!s.available} aria-pressed={time === s.time}
                    onClick={() => onChange({ date, time: s.time })}
                    className={`rounded-lg border px-2 py-2 text-sm font-medium transition ${
                      time === s.time ? 'border-brand bg-brand text-white'
                        : s.available ? 'border-gray-300 bg-white hover:border-brand hover:text-brand'
                        : 'cursor-not-allowed border-gray-100 bg-gray-100 text-gray-400 line-through'}`}>
                    {fmtTime(s.time)}
                  </button>
                ))}
              </div>
            )}
        </div>
      )}
    </div>
  )
}
