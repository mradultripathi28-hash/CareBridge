// Needs a real Redis: REDIS_URL=redis://127.0.0.1:6379 node test/redis.test.js. Skipped when unset (CI provides one).
import './setup.js'
if (!process.env.REDIS_URL) { console.log('REDIS_URL not set: Redis tests skipped (CI runs them against a Redis service)'); process.exit(0) }
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
const { rateLimit, loginGuard } = await import('../src/security.js')
const { viaRedis, pingRedis, closeRedis, NO } = await import('../src/redis.js')
const { enqueue, register, createWorker, drain, schedule, queueStats, closeQueue } = await import('../src/queue.js')
const { seed } = await import('../src/seed.js')
await import('../src/jobs.js')
await seed()

const uid = randomBytes(4).toString('hex')
const waitFor = async (fn, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)) } throw new Error('timed out waiting for condition') }
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
const hit = async (lim, ip) => { let r = 'ok'; await lim({ ip }, { setHeader() {} }, (e) => { r = e?.status ?? 'ok' }); return r }
let worker
try {
  assert.equal((await pingRedis()).status, 'ok')

  // Two limiter instances stand in for two servers: they must share one count.
  const A = rateLimit({ windowMs: 5000, max: 3, name: `shared-${uid}` }), B = rateLimit({ windowMs: 5000, max: 3, name: `shared-${uid}` })
  assert.deepEqual([await hit(A, '9.9.9.9'), await hit(B, '9.9.9.9'), await hit(A, '9.9.9.9'), await hit(B, '9.9.9.9'), await hit(A, '9.9.9.9')], ['ok', 'ok', 'ok', 429, 429])
  assert.equal(await hit(B, '8.8.8.8'), 'ok')
  const C = rateLimit({ windowMs: 300, max: 1, name: `win-${uid}` })
  assert.equal(await hit(C, '7.7.7.7'), 'ok'); assert.equal(await hit(C, '7.7.7.7'), 429)
  await new Promise((r) => setTimeout(r, 450))
  assert.equal(await hit(C, '7.7.7.7'), 'ok')
  t('rate limit is counted once across instances and resets after its window')

  const g1 = loginGuard({ max: 2, lockMs: 60000 }), g2 = loginGuard({ max: 2, lockMs: 60000 }), g3 = loginGuard({ max: 2, lockMs: 60000 })
  await g1.fail('4.4.4.4', `A${uid}@b.c`); await g1.fail('4.4.4.4', `A${uid}@b.c`)
  await assert.rejects(() => g2.check('4.4.4.4', `A${uid}@b.c`), (e) => e.status === 429)    // g2 never saw a failure itself
  await g2.ok('4.4.4.4', `A${uid}@b.c`)
  await g3.check('4.4.4.4', `A${uid}@b.c`)
  t('login lockout is shared between instances and cleared on success')

  const keys = await viaRedis((c) => c.keys('cb:*'))
  assert.ok(keys !== NO && keys.length > 0)
  assert.ok(!keys.some((k) => /9\.9\.9\.9|4\.4\.4\.4|@/.test(k)), 'no IP or e-mail in Redis keys')
  t('Redis keys contain no IP addresses or e-mails')

  // De-duplication by jobId, with no worker running yet.
  let dedupeRuns = 0
  register(`rt.dedupe`, async () => { dedupeRuns++ })
  const before = (await queueStats()).counts.waiting
  const e1 = await enqueue('rt.dedupe', {}, { jobId: `dd-${uid}` }), e2 = await enqueue('rt.dedupe', {}, { jobId: `dd-${uid}` })
  assert.equal(e1.queued, true); assert.equal(e1.id, e2.id)
  assert.equal((await queueStats()).counts.waiting - before, 1)
  t('enqueueing the same jobId twice stores one job')

  // Retries.
  let flaky = 0
  register('rt.flaky', async () => { flaky++; if (flaky < 3) throw new Error('temporary') })
  register('rt.dead', async () => { throw new Error('always fails') })
  worker = createWorker({ concurrency: 3 })
  await enqueue('rt.flaky', {}, { attempts: 4, backoff: { type: 'fixed', delay: 50 } })
  await enqueue('rt.dead', {}, { attempts: 2, backoff: { type: 'fixed', delay: 50 }, jobId: `dead-${uid}` })
  await waitFor(() => dedupeRuns === 1 && flaky === 3)
  assert.equal(dedupeRuns, 1); assert.equal(flaky, 3)
  t('a job that fails twice is retried and succeeds on the third attempt; a deduplicated job runs once')

  await waitFor(async () => (await queueStats()).failed.some((j) => j.name === 'rt.dead'))
  const dead = (await queueStats()).failed.find((j) => j.name === 'rt.dead')
  assert.equal(dead.attempts, 2); assert.match(dead.reason, /always fails/)
  t('a job that keeps failing stops after its attempts and is visible in the failed list')

  await schedule(); await schedule()                                                          // idempotent
  const d = await drain({ maxMs: 15000 })
  assert.equal(d.mode, 'redis'); assert.ok(d.ms < 16000)
  t('periodic jobs can be scheduled repeatedly and a serverless drain completes within its budget')

  await worker.close()
  assert.equal(await worker.isRunning(), false)
  t('worker shuts down cleanly')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally {
  await worker?.close().catch(() => {}); await closeQueue().catch(() => {}); await closeRedis().catch(() => {})
  process.exit(process.exitCode ?? 0)
}
