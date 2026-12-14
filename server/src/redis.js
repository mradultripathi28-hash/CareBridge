import { Redis } from 'ioredis'

// Shared Redis access. Everything degrades safely when REDIS_URL is unset or Redis is down:
// callers get NO back and use their in-process fallback, so a Redis outage never takes the site down.
//   REDIS_URL   redis://... or rediss://... (TLS; Upstash, Redis Cloud, ElastiCache, a container)
export const NO = Symbol('no-redis')
export const redisUrl = () => process.env.REDIS_URL ?? ''
export const hasRedis = () => Boolean(redisUrl())

let client = null
let downUntil = 0
let lastLog = 0
const BREAKER_MS = 10_000

function logDown(msg) {
  if (Date.now() - lastLog > 30_000) { lastLog = Date.now(); console.error(`redis: ${msg}; using in-memory fallbacks`) }
}

const attach = (c) => c.on('error', (e) => logDown(e.code ?? e.message))

// Connection for request-path commands: fails fast instead of queueing forever.
function shared() {
  if (!hasRedis()) return null
  if (!client) {
    client = new Redis(redisUrl(), { maxRetriesPerRequest: 1, commandTimeout: 2000, connectTimeout: 3000, retryStrategy: (n) => Math.min(n * 200, 3000) })
    attach(client)
  }
  return client
}

// Connection for BullMQ (it requires maxRetriesPerRequest: null for its blocking commands).
export function bullConnection() {
  const c = new Redis(redisUrl(), { maxRetriesPerRequest: null, connectTimeout: 3000, retryStrategy: (n) => Math.min(n * 200, 3000) })
  attach(c)
  return c
}

export const redisDown = () => Date.now() < downUntil

// Runs fn(client). Returns NO when Redis is not configured, is marked down, or the command fails.
export async function viaRedis(fn) {
  const c = shared()
  if (!c || redisDown()) return NO
  try { return await fn(c) } catch (e) {
    downUntil = Date.now() + BREAKER_MS
    logDown(e.code ?? e.message)
    return NO
  }
}

export async function pingRedis() {
  if (!hasRedis()) return { status: 'not_configured' }
  const t = Date.now()
  const c = shared()
  try { await c.ping(); downUntil = 0; return { status: 'ok', latencyMs: Date.now() - t } } catch { return { status: 'down' } }
}

export async function closeRedis() {
  const c = client; client = null
  if (c) await c.quit().catch(() => c.disconnect())
}

// Atomic fixed-window counter: returns the hit count in the current window.
const INCR_WINDOW = `local c = redis.call('INCR', KEYS[1]); if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end; return c`
export async function incrWindow(key, windowMs) {
  const n = await viaRedis((c) => c.eval(INCR_WINDOW, 1, key, String(windowMs)))
  return n === NO ? NO : Number(n)
}
