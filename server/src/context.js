import { AsyncLocalStorage } from 'node:async_hooks'

// Per-request context (request id, client IP) so audit entries can carry it without changing every call site.
export const requestContext = new AsyncLocalStorage()

// AUDIT_IP=full (default) stores the client IP; "truncate" drops the host part (IPv4 /24, IPv6 /48); "off" stores none.
export function auditIp(ip) {
  const mode = (process.env.AUDIT_IP ?? 'full').toLowerCase()
  if (!ip || mode === 'off' || mode === '0') return null
  const clean = String(ip).replace(/^::ffff:/, '')
  if (mode !== 'truncate') return clean.slice(0, 45)
  if (clean.includes(':')) return clean.split(':').slice(0, 3).join(':') + '::'
  return clean.split('.').slice(0, 3).join('.') + '.0'
}
