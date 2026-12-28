import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from './auth.jsx'
import NotificationBell from './NotificationBell.jsx'
import Assistant from './Assistant.jsx'
import { Icon } from './icons.jsx'

const ROLE = { patient: 'Patient', doctor: 'Doctor', admin: 'Administrator', lab: 'Laboratory', pharmacist: 'Pharmacy', receptionist: 'Reception' }

// The open section lives in the address (?tab=), so it survives a refresh and can be linked to.
export function useTab(keys) {
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  return [keys.includes(asked) ? asked : keys[0], (k) => setParams({ tab: k }, { replace: true })]
}

// groups: [[heading, [[key, label, icon, count?], ...]], ...]
export function Shell({ groups, tab, onTab, title, actions, onSearch, children }) {
  const { user, logout } = useAuth()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const all = groups.flatMap(([, items]) => items)
  const matches = q.trim() ? all.filter(([, l]) => l.toLowerCase().includes(q.trim().toLowerCase())) : []
  const go = (k) => { onTab(k); setOpen(false); setQ('') }
  const submit = (e) => {
    e.preventDefault()
    if (matches.length) go(matches[0][0])
    else if (q.trim() && onSearch) { onSearch(q.trim()); setQ('') }
  }
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && (setOpen(false), setQ(''))
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // On phones tables are shown as cards, so every cell carries its column heading (styled in index.css).
  useEffect(() => {
    const label = () => document.querySelectorAll('#main table').forEach((table) => {
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim())
      table.querySelectorAll('tbody tr').forEach((tr) => [...tr.children].forEach((td, i) => {
        if (heads[i] && td.colSpan === 1 && td.dataset.label !== heads[i]) td.dataset.label = heads[i]
      }))
    })
    label()
    const watch = new MutationObserver(label)
    watch.observe(document.getElementById('main'), { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [])

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main" className="skip-link">Skip to main content</a>
      {open && <button className="fixed inset-0 z-20 bg-black/30 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-30 flex w-60 flex-col overflow-y-auto border-r border-gray-200 bg-white transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full max-lg:invisible'}`}>
        <Link to="/" className="flex items-center gap-2 px-5 py-4 text-lg font-extrabold text-brand-dark"><img src="/logo-mark.svg" alt="" className="h-5 w-auto" /><span className="text-[#0b2a5b]">CareBridge</span></Link>
        <div className="mx-3 mb-3 flex items-center gap-3 rounded-xl border border-gray-200 p-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-brand">{user.name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{user.name}</span><span className="block text-xs text-gray-500">{ROLE[user.role]}</span></span>
        </div>
        <nav aria-label="Dashboard sections" className="flex-1 px-3 pb-4">
          {groups.map(([heading, items]) => (
            <div key={heading} className="mb-3">
              <p className="px-2 py-1 text-xs font-medium text-gray-400">{heading}</p>
              <ul>{items.map(([k, label, icon, count]) => (
                <li key={k}><button onClick={() => go(k)} aria-current={tab === k ? 'page' : undefined}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm ${tab === k ? 'bg-brand-soft font-semibold text-brand' : 'text-gray-600 hover:bg-gray-50'}`}>
                  <Icon name={icon} /><span className="flex-1">{label}</span>
                  {count > 0 && <span className="rounded-full bg-brand px-1.5 text-xs font-semibold text-white">{count}</span>}
                </button></li>
              ))}</ul>
            </div>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-2.5">
          <button className="rounded-lg border border-gray-200 p-2 lg:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button>
          <form onSubmit={submit} className="relative w-full max-w-sm" role="search">
            <input className="input" type="search" aria-label="Search" placeholder={onSearch ? 'Search sections or patients' : 'Search sections'} value={q} onChange={(e) => setQ(e.target.value)} />
            {q.trim() && (
              <ul className="absolute inset-x-0 top-full mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white text-sm shadow-lg">
                {matches.map(([k, l, icon]) => <li key={k}><button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-gray-50" onClick={() => go(k)}><Icon name={icon} />{l}</button></li>)}
                {onSearch && <li><button type="button" className="w-full px-3 py-2 text-left hover:bg-gray-50" onClick={() => { onSearch(q.trim()); setQ('') }}>Find patient “{q.trim()}”</button></li>}
                {!matches.length && !onSearch && <li className="px-3 py-2 text-gray-500">No section matches.</li>}
              </ul>
            )}
          </form>
          <div className="ml-auto flex items-center gap-1 text-gray-700">
            <Link to="/" className="hidden rounded-md px-2.5 py-1.5 text-sm hover:bg-gray-100 sm:block">Website</Link>
            <NotificationBell />
            <button className="btn-ghost whitespace-nowrap" onClick={() => { logout(); nav('/') }}>Sign out</button>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="flex-1 space-y-5 p-4 focus:outline-none sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
            {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
          </div>
          {children}
        </main>
        <footer className="border-t border-gray-200 px-4 py-3 max-sm:pb-20 text-center text-xs text-gray-500">In an emergency, call 112 or your local emergency number. · <Link className="underline" to="/privacy">Privacy notice</Link></footer>
      </div>
      <Assistant />
    </div>
  )
}
