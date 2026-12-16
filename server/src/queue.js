import { Queue, Worker, UnrecoverableError } from 'bullmq'
import { hasRedis, bullConnection, redisDown, pingRedis } from './redis.js'
import { HttpError } from './util.js'

// Background jobs on BullMQ (Redis). Nothing here depends on an in-process timer:
//  - producers call enqueue(); jobs are stored in Redis with retries and de-duplication
//  - a worker process (src/worker.js) or the cron-driven drain() consumes them
// Without Redis, enqueue() runs the job inline, so features still work in development (but without retries).
export const QUEUE = 'carebridge'
export const handlers = {}
export const register = (name, fn) => { handlers[name] = fn }

const DEFAULTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 2000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
}

let queue = null
let queueConn = null
function getQueue() {
  if (!queue) { queueConn = bullConnection(); queue = new Queue(QUEUE, { connection: queueConn }) }
  return queue
}

async function runInline(name, data) {
  const h = handlers[name]
  if (!h) throw new Error(`No handler registered for job "${name}"`)
  return h(data ?? {}, { name, attemptsMade: 0, inline: true })
}

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('redis timeout')), ms).unref())

// opts: { jobId } de-duplicates (a job with the same id is ignored while retained), { delay } ms, plus any BullMQ job option.
// Returns { queued: true, id } or { queued: false, inline: true, result }.
export async function enqueue(name, data = {}, opts = {}) {
  if (!handlers[name]) throw new Error(`Unknown job "${name}"`)
  if (hasRedis() && !redisDown()) {
    try {
      const job = await Promise.race([getQueue().add(name, data, { ...DEFAULTS, ...opts }), timeout(3000)])
      return { queued: true, id: job.id }
    } catch (e) {
      console.error(`queue: could not enqueue ${name} (${e.message}); running inline`)
    }
  }
  try { return { queued: false, inline: true, result: await runInline(name, data) } } catch (e) {
    console.error(`job ${name} failed inline: ${e.message}`)
    return { queued: false, inline: true, error: true }
  }
}

function processor(job) {
  const h = handlers[job.name]
  if (!h) throw new UnrecoverableError(`No handler registered for job "${job.name}"`)
  return h(job.data ?? {}, job)
}

export function createWorker({ concurrency = 5 } = {}) {
  const w = new Worker(QUEUE, processor, { connection: bullConnection(), concurrency, autorun: true })
  // Log only job name, id and attempt: payloads may hold personal data.
  w.on('failed', (job, err) => console.error(`job ${job?.name}#${job?.id} failed (attempt ${job?.attemptsMade}/${job?.opts?.attempts}): ${String(err?.message).slice(0, 200)}`))
  w.on('error', (err) => console.error('worker error:', String(err?.message).slice(0, 200)))
  return w
}

// Recurring jobs live in Redis too (BullMQ job schedulers), so several workers never double-schedule.
export const SCHEDULES = [
  { id: 'reminders-hourly', name: 'reminders.sweep', every: 60 * 60 * 1000 },
  { id: 'payments-expire', name: 'payments.expire', every: 5 * 60 * 1000 },
  { id: 'audit-purge', name: 'audit.purge', every: 24 * 60 * 60 * 1000 },
]
export async function schedule() {
  for (const s of SCHEDULES) await getQueue().upsertJobScheduler(s.id, { every: s.every }, { name: s.name, data: {}, opts: DEFAULTS })
}

// Serverless-friendly processing: enqueue the due periodic jobs (once per time bucket), run a short-lived
// worker until the queue is idle or maxMs passes, then stop. Call it from a cron (see /api/internal/drain).
export async function drain({ maxMs = 20_000 } = {}) {
  const started = Date.now()
  if (!hasRedis()) {
    const ran = {}
    for (const s of SCHEDULES) ran[s.name] = await runInline(s.name, {}).catch((e) => ({ error: String(e.message).slice(0, 100) }))
    return { mode: 'inline', ran, ms: Date.now() - started }
  }
  if ((await pingRedis()).status !== 'ok') throw new HttpError(503, 'Redis is unreachable')
  const q = getQueue()
  for (const s of SCHEDULES) await q.add(s.name, {}, { ...DEFAULTS, jobId: `${s.id}-${Math.floor(started / s.every)}` })
  const worker = createWorker({ concurrency: 5 })
  try {
    for (;;) {
      const c = await q.getJobCounts('waiting', 'active', 'prioritized')
      if (!c.waiting && !c.active && !c.prioritized) break
      if (Date.now() - started > maxMs) break
      await new Promise((r) => setTimeout(r, 150))
    }
  } finally { await worker.close() }
  return { mode: 'redis', counts: await q.getJobCounts('waiting', 'active', 'delayed', 'failed'), ms: Date.now() - started }
}

export async function queueStats() {
  if (!hasRedis()) return null
  const q = getQueue()
  const counts = await q.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed')
  const failed = (await q.getFailed(0, 9)).map((j) => ({ id: j.id, name: j.name, attempts: j.attemptsMade, reason: String(j.failedReason ?? '').slice(0, 200), at: j.finishedOn ? new Date(j.finishedOn).toISOString() : null }))
  return { counts, failed }
}

export async function closeQueue() {
  const q = queue, c = queueConn
  queue = null; queueConn = null
  if (q) await q.close().catch(() => {})
  if (c) await c.quit().catch(() => c.disconnect())
}
