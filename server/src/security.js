import { randomUUID } from 'node:crypto'
import { HttpError } from './util.js'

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
  next()
}

// Sliding-window limiter held in memory. With several server instances use a shared store (Redis).
export function rateLimit({ windowMs, max, key = (req) => req.ip, message = 'Too many attempts. Please wait and try again.' }) {
  const hits = new Map()
  return (req, res, next) => {
    const now = Date.now()
    const k = key(req)
    const recent = (hits.get(k) ?? []).filter((t) => now - t < windowMs)
    recent.push(now)
    hits.set(k, recent)
    if (hits.size > 10000) for (const [kk, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(kk)
    if (recent.length > max) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)))
      return next(new HttpError(429, message))
    }
    next()
  }
}

// Failed-login lockout per account+IP: after `max` failures, blocks for `lockMs`. Success clears it.
export function loginGuard({ max = 5, lockMs = 15 * 60 * 1000 } = {}) {
  const fails = new Map()
  const k = (ip, email) => `${ip}|${String(email ?? '').toLowerCase()}`
  return {
    check(ip, email) {
      const f = fails.get(k(ip, email))
      if (f && f.count >= max && Date.now() - f.last < lockMs) throw new HttpError(429, 'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.')
    },
    fail(ip, email) {
      const key = k(ip, email), f = fails.get(key)
      const fresh = !f || Date.now() - f.last >= lockMs
      fails.set(key, { count: fresh ? 1 : f.count + 1, last: Date.now() })
      if (fails.size > 10000) fails.clear()
    },
    ok(ip, email) { fails.delete(k(ip, email)) },
  }
}
