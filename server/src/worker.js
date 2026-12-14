// Dedicated worker process: `node src/worker.js`. Run one or more next to the API (see docker-compose.yml).
import { assertConfig } from './config.js'
assertConfig()
const { hasRedis, closeRedis } = await import('./redis.js')
if (!hasRedis()) { console.error('REDIS_URL is required to run the worker.'); process.exit(1) }
const { migrate, db } = await import('./db.js')
await import('./jobs.js')
const { createWorker, schedule, closeQueue } = await import('./queue.js')

await migrate()
await schedule()
const worker = createWorker({ concurrency: Number(process.env.WORKER_CONCURRENCY ?? 5) })
console.log('Worker started')

let closing = false
async function shutdown(sig) {
  if (closing) return
  closing = true
  console.log(`${sig} received, finishing active jobs`)
  setTimeout(() => process.exit(1), 25000).unref()
  await worker.close().catch(() => {})
  await closeQueue(); await closeRedis(); await db.close().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e))
