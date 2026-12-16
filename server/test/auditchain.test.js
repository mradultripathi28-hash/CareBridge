// Audit hash chain: appends are chained, tampering is detected and located, concurrent writes stay in order.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const { audit } = await import('../src/services.js')
const { verifyChain } = await import('../src/auditchain.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
const call = async (m, p, b, tk) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) } }
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const admin = await login('admin@carebridge.test'), patient = await login('patient@carebridge.test')

  let v = await verifyChain()
  assert.equal(v.ok, true); assert.ok(v.checked >= 2); assert.equal(v.firstSeq, 1)
  const rows = await query('SELECT seq, prev_hash, hash FROM audit_log WHERE hash IS NOT NULL ORDER BY seq')
  assert.equal(rows[0].prev_hash, 'GENESIS')
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].prev_hash, rows[i - 1].hash)
  t('entries are chained from a genesis value and verify clean')

  await Promise.all(Array.from({ length: 25 }, (_, i) => audit(null, 'load_test', 'x', i)))
  v = await verifyChain()
  assert.equal(v.ok, true)
  assert.equal(Number((await query(`SELECT count(*)::int AS n FROM audit_log WHERE action='load_test'`))[0].n), 25)
  assert.deepEqual((await query('SELECT seq FROM audit_log WHERE hash IS NOT NULL ORDER BY seq')).map((r, i) => Number(r.seq) - i - (Number(rows[0].seq))).every((d) => d === 0), true)
  t('25 concurrent writes get unique, gap-free sequence numbers')

  assert.equal((await call('GET', '/admin/audit/verify')).status, 401)
  assert.equal((await call('GET', '/admin/audit/verify', null, patient)).status, 403)
  const api = await call('GET', '/admin/audit/verify', null, admin)
  assert.equal(api.status, 200); assert.equal(api.body.ok, true); assert.ok(api.body.head.hash.length === 64)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='audit_verify'`)).length)
  t('verification is admin-only, returns the head hash and is itself audited')

  // --- tamper: edit a field in the middle
  const mid = (await query(`SELECT seq FROM audit_log WHERE action='load_test' ORDER BY seq OFFSET 10 LIMIT 1`))[0].seq
  await query(`UPDATE audit_log SET entity='forged' WHERE seq=$1`, [mid])
  v = await verifyChain()
  assert.equal(v.ok, false); assert.equal(v.problems.length, 1); assert.equal(Number(v.problems[0].seq), Number(mid)); assert.match(v.problems[0].problem, /edited/)
  assert.equal((await call('GET', '/admin/audit/verify', null, admin)).body.ok, false)
  await query(`UPDATE audit_log SET entity='x' WHERE seq=$1`, [mid])
  assert.equal((await verifyChain()).ok, true)
  t('an edited entry is detected and located; restoring it makes the chain valid again')

  // --- tamper: remove an entry
  const gone = (await query(`SELECT seq, user_id, action, entity, entity_id, request_id, ip, created_at, prev_hash, hash FROM audit_log WHERE action='load_test' ORDER BY seq OFFSET 5 LIMIT 1`))[0]
  await query('DELETE FROM audit_log WHERE seq=$1', [gone.seq])
  v = await verifyChain()
  assert.equal(v.ok, false); assert.match(v.problems[0].problem, /missing/)
  await query(`INSERT INTO audit_log (user_id,action,entity,entity_id,request_id,ip,created_at,seq,prev_hash,hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [gone.user_id, gone.action, gone.entity, gone.entity_id, gone.request_id, gone.ip, gone.created_at, gone.seq, gone.prev_hash, gone.hash])
  assert.equal((await verifyChain()).ok, true)
  t('a removed entry is detected')

  // --- retention purge of the oldest entries is not reported as tampering; legacy rows are counted, not checked
  await query('DELETE FROM audit_log WHERE seq <= 3')
  await query(`INSERT INTO audit_log (action, entity) VALUES ('legacy', 'old')`)
  v = await verifyChain()
  assert.equal(v.ok, true); assert.equal(v.firstSeq, 4); assert.equal(v.unchained, 1)
  t('purging the oldest entries and pre-chain legacy rows do not cause false alarms')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
