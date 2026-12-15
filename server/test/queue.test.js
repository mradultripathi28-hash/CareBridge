// Job/queue plumbing without Redis: inline fallback, the cron drain endpoint, admin system status.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL // this suite is about the no-Redis path, even when CI provides one
process.env.CRON_SECRET = 'c'.repeat(32)
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { enqueue, register, drain, handlers } = await import('../src/queue.js')
await import('../src/jobs.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
const call = async (method, path, token, headers = {}) => {
  const res = await fetch(base + path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const login = async (email) => (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo@1234' }) })).json()).token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  // inline fallback: job runs immediately, errors are contained
  let ran = 0
  register('test.ok', async (d) => { ran += d.n })
  register('test.boom', async () => { throw new Error('boom') })
  const a = await enqueue('test.ok', { n: 2 })
  assert.equal(a.queued, false); assert.equal(a.inline, true); assert.equal(ran, 2)
  const b = await enqueue('test.boom')
  assert.equal(b.error, true)
  await assert.rejects(() => enqueue('no.such.job'), /Unknown job/)
  assert.ok(handlers['reminders.sweep'] && handlers['payments.expire'])
  t('without Redis jobs run inline, failures are contained, unknown jobs are rejected')

  const d = await drain()
  assert.equal(d.mode, 'inline'); assert.ok('reminders.sweep' in d.ran && 'payments.expire' in d.ran)
  t('drain without Redis runs the periodic jobs once')

  assert.equal((await call('GET', '/internal/drain')).status, 401)
  assert.equal((await call('GET', '/internal/drain', 'x', { Authorization: 'Bearer wrong' })).status, 401)
  const ok = await call('GET', '/internal/drain', null, { Authorization: `Bearer ${process.env.CRON_SECRET}` })
  assert.equal(ok.status, 200); assert.equal(ok.body.mode, 'inline')
  assert.equal((await call('POST', '/internal/drain', null, { Authorization: `Bearer ${process.env.CRON_SECRET}` })).status, 200)
  const secret = process.env.CRON_SECRET; delete process.env.CRON_SECRET
  assert.equal((await call('GET', '/internal/drain', null, { Authorization: `Bearer ${secret}` })).status, 404) // disabled without a secret
  process.env.CRON_SECRET = 'short'
  assert.equal((await call('GET', '/internal/drain', null, { Authorization: 'Bearer short' })).status, 404)   // weak secrets are refused
  t('cron drain endpoint: disabled without a strong secret, 401 on wrong secret, runs with the right one')

  const admin = await login('admin@carebridge.test'), patient = await login('patient@carebridge.test')
  assert.equal((await call('GET', '/admin/system')).status, 401)
  assert.equal((await call('GET', '/admin/system', patient)).status, 403)
  const sys = await call('GET', '/admin/system', admin)
  assert.equal(sys.status, 200)
  assert.equal(sys.body.redis.status, 'not_configured'); assert.equal(sys.body.rateLimiting, 'per-instance (memory)'); assert.equal(sys.body.queue, null)
  t('admin system status is admin-only and reports the active modes honestly')

  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
