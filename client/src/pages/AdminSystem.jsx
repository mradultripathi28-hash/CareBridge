import { useFetch, Loading } from '../ui.jsx'

const dot = (ok) => <span className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${ok ? 'bg-green-500' : 'bg-amber-500'}`} aria-hidden="true" />

export function SystemStatus() {
  const { data, error, loading, reload } = useFetch('/admin/system')
  if (loading || error) return <Loading error={error} retry={reload} />
  const redisOk = data.redis.status === 'ok'
  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between"><h2 className="font-semibold text-brand-dark">System status</h2><button className="btn-ghost" onClick={reload}>Refresh</button></div>
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-gray-500">Redis</dt><dd>{dot(redisOk || data.redis.status === 'not_configured')}{data.redis.status.replace('_', ' ')}{data.redis.latencyMs != null && ` (${data.redis.latencyMs} ms)`}</dd></div>
        <div><dt className="text-gray-500">Rate limiting</dt><dd>{dot(data.rateLimiting.startsWith('shared'))}{data.rateLimiting}</dd></div>
        <div><dt className="text-gray-500">Background jobs</dt><dd>{dot(data.jobs.startsWith('redis (') )}{data.jobs}</dd></div>
      </dl>
      {!redisOk && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Without Redis, rate limits and sign-in lockouts apply per server instance and jobs run without retries. Set REDIS_URL for production.</p>}
      {data.queue && (
        <>
          <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-5">
            {Object.entries(data.queue.counts).map(([k, v]) => <div key={k} className="rounded-lg bg-gray-50 p-3"><p className="text-xl font-bold">{v}</p><p className="text-xs capitalize text-gray-500">{k}</p></div>)}
          </div>
          {data.queue.failed.length > 0 && (
            <table className="w-full text-sm"><thead><tr className="border-b text-left text-gray-500"><th className="py-1 pr-3">Failed job</th><th className="pr-3">Attempts</th><th>Reason</th></tr></thead>
              <tbody>{data.queue.failed.map((j) => <tr key={j.id} className="border-b border-gray-100"><td className="py-1 pr-3">{j.name}</td><td className="pr-3">{j.attempts}</td><td className="text-gray-600">{j.reason}</td></tr>)}</tbody></table>
          )}
        </>
      )}
    </section>
  )
}
