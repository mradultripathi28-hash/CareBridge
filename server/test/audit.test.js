// Audit entries carry the request id and (policy-controlled) client IP; optional retention purge.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const { auditIp } = await import('../src/context.js')
const { validateConfig } = await import('../src/config.js')
const { handlers } = await import('../src/queue.js')
await import('../src/jobs.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
const login = (email) => fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo@1234' }) })
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const res = await login('patient@carebridge.test')
  const rid = res.headers.get('x-request-id')
  const [a] = await query(`SELECT * FROM audit_log WHERE action='login' ORDER BY id DESC LIMIT 1`)
  assert.equal(a.request_id, rid); assert.match(a.ip, /^(127\.0\.0\.1|::1)$/)
  t('a login audit entry carries the same request id the client received, and the client IP')

  process.env.AUDIT_IP = 'truncate'
  assert.equal(auditIp('203.0.113.77'), '203.0.113.0'); assert.equal(auditIp('::ffff:198.51.100.9'), '198.51.100.0')
  assert.equal(auditIp('2001:db8:abcd:1234::1'), '2001:db8:abcd::')
  const r2 = await login('patient@carebridge.test')
  const [b] = await query(`SELECT ip FROM audit_log WHERE request_id=$1`, [r2.headers.get('x-request-id')])
  assert.ok(b.ip.endsWith('.0') || b.ip.endsWith('::'))
  process.env.AUDIT_IP = 'off'
  const r3 = await login('patient@carebridge.test')
  assert.equal((await query(`SELECT ip FROM audit_log WHERE request_id=$1`, [r3.headers.get('x-request-id')]))[0].ip, null)
  delete process.env.AUDIT_IP
  t('IP storage can be truncated or switched off')

  const tok = (await (await login('admin@carebridge.test')).json()).token
  const list = await (await fetch(base + '/admin/audit?limit=5', { headers: { Authorization: `Bearer ${tok}` } })).json()
  assert.ok('request_id' in list.rows[0] && 'ip' in list.rows[0])
  assert.equal((await fetch(base + '/admin/audit')).status, 401)
  t('the admin audit viewer shows request id and IP, and stays admin-only')

  await query(`INSERT INTO audit_log (user_id,action,entity,created_at) VALUES (NULL,'old_event','x', now() - interval '400 days')`)
  assert.deepEqual(await handlers['audit.purge']({}), { purged: 0, skipped: 'retention not configured' })
  assert.equal((await query(`SELECT count(*)::int AS n FROM audit_log WHERE action='old_event'`))[0].n, 1)
  process.env.AUDIT_RETENTION_DAYS = '365'
  assert.equal((await handlers['audit.purge']({})).purged, 1)
  assert.equal((await query(`SELECT count(*)::int AS n FROM audit_log WHERE action='old_event'`))[0].n, 0)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='audit_purged'`)).length)
  assert.equal((await query(`SELECT count(*)::int AS n FROM audit_log WHERE action='login'`))[0].n >= 3, true)
  assert.equal(validateConfig({ AUDIT_RETENTION_DAYS: '30' }).length, 1)
  assert.equal(validateConfig({ AUDIT_RETENTION_DAYS: '365', AUDIT_IP: 'truncate' }).length, 0)
  assert.equal(validateConfig({ AUDIT_IP: 'weird' }).length, 1)
  t('retention is off unless configured (minimum 90 days); the purge removes only old rows and is itself audited')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
