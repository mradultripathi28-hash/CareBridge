import { randomUUID, createHash } from 'node:crypto'
import { HttpError } from './util.js'
import { NO, viaRedis, incrWindow } from './redis.js'
import { requestContext } from './context.js'

// Security headers (a small subset of what helmet sets; the API serves JSON, not pages).
export function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site')
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  res.setHeader('Cache-Control', 'no-store') // responses contain personal health data
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  next()
}

// Request id + one structured log line per request (no bodies, no tokens, no query strings).
export function requestLog(req, res, next) {
  const id = randomUUID()
  req.id = id
  res.setHeader('X-Request-Id', id)
  if (process.env.REQUEST_LOG === '1') {
    const start = Date.now()
    res.on('finish', () => console.log(JSON.stringify({ id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Date.now() - start })))
  }
  requestContext.run({ requestId: id, ip: req.ip }, next)
}

// Keys never put an IP or e-mail into Redis in clear text.
const hashKey = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 32)

// Rate limiter. With REDIS_URL it is a fixed window counted in Redis, shared by every server instance
// (so it holds on serverless and behind load balancers). Without Redis, or while Redis is unreachable, it
// falls back to a per-process sliding window, which is weaker but never blocks real users by mistake.
let limiterSeq = 0
export function rateLimit({ windowMs, max, key = (req) => req.ip, message = 'Too many attempts. Please wait and try again.', name = `rl${++limiterSeq}` }) {
  const hits = new Map()
  const local = (k) => {
    const now = Date.now()
    const recent = (hits.get(k) ?? []).filter((t) => now - t < windowMs)
    recent.push(now)
    hits.set(k, recent)
    if (hits.size > 10000) for (const [kk, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(kk)
    return recent.length
  }
  return async (req, res, next) => {
    const k = String(key(req))
    let count = await incrWindow(`cb:rl:${name}:${hashKey(k)}`, windowMs)
    if (count === NO) count = local(k)
    if (count > max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)))
      return next(new HttpError(429, message))
    }
    next()
  }
}

// Failed-login lockout per account+IP: after `max` failures, blocks for `lockMs`. Success clears it.
// The count is kept in Redis when available (shared lockout) and always also in process memory, so a
// Redis outage still leaves per-instance protection in place.
export function loginGuard({ max = 5, lockMs = 15 * 60 * 1000 } = {}) {
  const fails = new Map()
  const k = (ip, email) => `${ip}|${String(email ?? '').toLowerCase()}`
  const rkey = (ip, email) => `cb:lock:${hashKey(k(ip, email))}`
  return {
    async check(ip, email) {
      const f = fails.get(k(ip, email))
      let locked = Boolean(f && f.count >= max && Date.now() - f.last < lockMs)
      if (!locked) {
        const n = await viaRedis((c) => c.get(rkey(ip, email)))
        locked = n !== NO && Number(n) >= max
      }
      if (locked) throw new HttpError(429, 'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.')
    },
    async fail(ip, email) {
      const key = k(ip, email), f = fails.get(key)
      const fresh = !f || Date.now() - f.last >= lockMs
      fails.set(key, { count: fresh ? 1 : f.count + 1, last: Date.now() })
      if (fails.size > 10000) fails.clear()
      await viaRedis((c) => c.multi().incr(rkey(ip, email)).pexpire(rkey(ip, email), lockMs).exec())
    },
    async ok(ip, email) {
      fails.delete(k(ip, email))
      await viaRedis((c) => c.del(rkey(ip, email)))
    },
  }
}
