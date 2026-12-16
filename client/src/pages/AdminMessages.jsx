import { useState } from 'react'
import { post } from '../api.js'
import { useFetch, Loading, ErrorMsg } from '../ui.jsx'

const STYLE = { sent: 'bg-blue-100 text-blue-800', delivered: 'bg-green-100 text-green-800', failed: 'bg-red-100 text-red-800', bounced: 'bg-red-100 text-red-800', complained: 'bg-red-100 text-red-800', skipped: 'bg-gray-200 text-gray-600', queued: 'bg-amber-100 text-amber-800', sending: 'bg-amber-100 text-amber-800' }

export function MessagesAdmin() {
  const [status, setStatus] = useState('')
  const { data, error, loading, reload } = useFetch(`/admin/messages${status ? `?status=${status}` : ''}`)
  const [msg, setMsg] = useState('')
  if (loading || error) return <Loading error={error} retry={reload} />
  const retry = async (id) => { setMsg(''); try { await post(`/admin/messages/${id}/retry`); reload() } catch (e) { setMsg(e.message) } }
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><label className="label" htmlFor="ms">Status</label>
          <select id="ms" className="input max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>{['queued', 'sent', 'delivered', 'failed', 'bounced', 'complained', 'skipped'].map((s) => <option key={s}>{s}</option>)}
          </select></div>
        <p className="text-sm text-gray-600">E-mail: <b>{data.providers.email ?? 'not configured'}</b> · SMS: <b>{data.providers.sms ?? 'not configured'}</b></p>
      </div>
      {(!data.providers.email || !data.providers.sms) && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Messages for an unconfigured channel are recorded as <b>skipped</b>; nothing is sent. Set the provider variables in the server environment.</p>}
      <ErrorMsg>{msg}</ErrorMsg>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-3">When</th><th className="pr-3">To</th><th className="pr-3">Channel</th><th className="pr-3">Kind</th><th className="pr-3">Status</th><th className="pr-3">Tries</th><th>Detail</th></tr></thead>
          <tbody>{data.items.map((m) => (
            <tr key={m.id} className="border-b border-gray-100">
              <td className="py-1 pr-3">{String(m.created_at).slice(0, 16).replace('T', ' ')}</td><td className="pr-3">{m.user_name}</td><td className="pr-3">{m.channel}</td><td className="pr-3">{m.category}</td>
              <td className="pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STYLE[m.status] ?? ''}`}>{m.status}</span></td>
              <td className="pr-3">{m.attempts}</td>
              <td className="text-xs text-gray-600">{m.skip_reason ?? m.last_error ?? ''}{m.status === 'failed' && m.retryable && <button className="btn-ghost ml-2" onClick={() => retry(m.id)}>Retry</button>}</td>
            </tr>))}</tbody>
        </table>
        {!data.items.length && <p className="py-4 text-center text-sm text-gray-500">No messages.</p>}
      </div>
    </section>
  )
}
