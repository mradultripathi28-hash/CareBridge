// Redis is configured but unreachable: everything must degrade to local behaviour, quickly and without errors.
import './setup.js'
process.env.REDIS_URL = 'redis://127.0.0.1:1'
import assert from 'node:assert/strict'
const { rateLimit, loginGuard } = await import('../src/security.js')
const { enqueue, register, drain, closeQueue } = await import('../src/queue.js')
const { closeRedis, pingRedis } = await import('../src/redis.js')
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const t0 = Date.now()
  const lim = rateLimit({ windowMs: 1000, max: 2, name: 'down' })
  const out = []
  for (let i = 0; i < 4; i++) await lim({ ip: '9.9.9.9' }, { setHeader() {} }, (e) => out.push(e?.status ?? 'ok'))
  assert.deepEqual(out, ['ok', 'ok', 429, 429])
  assert.ok(Date.now() - t0 < 8000, `limiter stayed responsive (${Date.now() - t0} ms)`)
  t('rate limiter falls back to memory and keeps limiting when Redis is down')

  const g = loginGuard({ max: 2, lockMs: 60000 })
  await g.fail('1.1.1.1', 'a@b.c'); await g.fail('1.1.1.1', 'a@b.c')
  await assert.rejects(() => g.check('1.1.1.1', 'a@b.c'), (e) => e.status === 429)
  await g.ok('1.1.1.1', 'a@b.c'); await g.check('1.1.1.1', 'a@b.c')
  t('login lockout still locks and unlocks locally when Redis is down')

  let ran = 0
  register('t.job', async () => { ran++ })
  const r = await enqueue('t.job')
  assert.equal(r.inline, true); assert.equal(ran, 1)
  await assert.rejects(() => drain(), (e) => e.status === 503)
  assert.equal((await pingRedis()).status, 'down')
  t('jobs run inline, drain reports 503, and status says "down" instead of hanging')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { await closeQueue().catch(() => {}); await closeRedis().catch(() => {}); process.exit(process.exitCode ?? 0) }
