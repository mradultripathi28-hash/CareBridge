import { Icon } from './icons.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { get, patch, post } from './api.js'

export default function NotificationBell() {
  const [data, setData] = useState({ unread: 0, items: [] })
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  const load = useCallback(() => { get('/notifications').then(setData).catch(() => {}) }, [])
  useEffect(() => {
    load()
    const id = setInterval(load, 30000)   // light polling; swap for SSE/websocket later
    return () => clearInterval(id)
  }, [load])
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const markAll = async () => { await post('/notifications/read-all'); load() }
  const markOne = async (n) => { if (!n.read) { await patch(`/notifications/${n.id}/read`); load() } }

  return (
    <div className="relative" ref={ref}>
      <button aria-label={`Notifications, ${data.unread} unread`} aria-expanded={open}
        onClick={() => { setOpen(!open); if (!open) load() }}
        className="relative rounded-md px-2.5 py-1.5 text-lg hover:bg-white/10">
        <Icon name="bell" className="size-5" />
        {data.unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-red-500 px-1 text-center text-[10px] leading-4 font-bold">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 max-w-[90vw] max-sm:fixed max-sm:inset-x-3 max-sm:top-16 max-sm:w-auto max-sm:max-w-none rounded-xl border border-gray-200 bg-white text-gray-800 shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2">
            <span className="font-semibold">Notifications</span>
            {data.unread > 0 && <button className="text-xs font-semibold text-brand" onClick={markAll}>Mark all read</button>}
          </div>
          <ul className="max-h-96 overflow-y-auto">
            {data.items.length === 0 && <li className="px-4 py-6 text-center text-sm text-gray-500">No notifications yet.</li>}
            {data.items.map((n) => (
              <li key={n.id}>
                <button onClick={() => markOne(n)} className={`block w-full border-b border-gray-100 px-4 py-2.5 text-left hover:bg-gray-50 ${n.read ? '' : 'bg-brand-soft/60'}`}>
                  <span className="block text-sm font-semibold">{n.title}</span>
                  {n.body && <span className="block text-xs text-gray-600">{n.body}</span>}
                  <span className="block text-[10px] text-gray-400">{new Date(n.created_at).toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
