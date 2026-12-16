import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto'
import { query, one } from './db.js'
import { JWT_SECRET } from './config.js'

// Time-based one-time passwords (RFC 6238, SHA-1, 6 digits, 30 s) for authenticator apps, plus single-use recovery codes.
// Written against the RFC with no extra dependency; verified against the RFC's test vectors in the test suite.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const STEP = 30

export const base32 = (buf) => {
  let bits = 0, val = 0, out = ''
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5 } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return out
}
export const fromBase32 = (s) => {
  let bits = 0, val = 0
  const out = []
  for (const c of String(s).toUpperCase().replace(/=+$/, '')) {
    const i = B32.indexOf(c); if (i < 0) throw new Error('bad base32')
    val = (val << 5) | i; bits += 5
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}

export const newSecret = () => base32(randomBytes(20))

// HOTP value for a counter (RFC 4226), 6 digits by default.
export function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter))
  const h = createHmac('sha1', secretBuf).update(msg).digest()
  const o = h[h.length - 1] & 15
  const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]
  return String(bin % 10 ** digits).padStart(digits, '0')
}
export const totp = (secretB32, atMs = Date.now(), digits = 6) => hotp(fromBase32(secretB32), Math.floor(atMs / 1000 / STEP), digits)

const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

// Accepts the current 30-second window and one either side (clock drift). Returns the matched step, or null.
// A step can be used only once (`lastStep`), so a code that was shoulder-surfed or intercepted cannot be replayed.
export function verifyTotp(secretB32, code, lastStep = 0, atMs = Date.now()) {
  const c = String(code ?? '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return null
  const buf = fromBase32(secretB32), now = Math.floor(atMs / 1000 / STEP)
  let hit = null
  for (const step of [now - 1, now, now + 1]) if (same(hotp(buf, step), c) && step > Number(lastStep) && (hit === null || step > hit)) hit = step
  return hit
}

// ---- secrets are stored encrypted (AES-256-GCM). Key: MFA_ENCRYPTION_KEY, else derived from JWT_SECRET. ----
const key = () => createHash('sha256').update(`carebridge-mfa|${process.env.MFA_ENCRYPTION_KEY || JWT_SECRET}`).digest()
export function seal(plain) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `v1.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${enc.toString('base64')}`
}
export function open(sealed) {
  const [v, iv, tag, enc] = String(sealed).split('.')
  if (v !== 'v1') throw new Error('unknown format')
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'))
  d.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(enc, 'base64')), d.final()]).toString('utf8')
}

// ---- policy ----
export const requiredRoles = () => new Set(String(process.env.MFA_REQUIRED_ROLES ?? '').split(',').map((s) => s.trim()).filter(Boolean))
export const isRequiredFor = (role) => requiredRoles().has(role)

export async function mfaInfo(user) {
  const row = await one('SELECT enabled FROM user_mfa WHERE user_id=$1', [user.id])
  const left = row?.enabled ? Number((await one('SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id=$1 AND used_at IS NULL', [user.id])).n) : 0
  return { enabled: Boolean(row?.enabled), required: isRequiredFor(user.role), recoveryCodesLeft: left }
}

const hashCode = (c) => createHash('sha256').update(String(c).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex')
// Ten 10-character codes, shown once (stored only as hashes).
export async function newRecoveryCodes(userId) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const codes = Array.from({ length: 10 }, () => { const b = randomBytes(10); const s = Array.from(b, (x) => alphabet[x % alphabet.length]).join(''); return `${s.slice(0, 5)}-${s.slice(5)}` })
  await query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [userId])
  for (const c of codes) await query('INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES ($1,$2)', [userId, hashCode(c)])
  return codes
}
export async function useRecoveryCode(userId, code) {
  const rows = await query('UPDATE mfa_recovery_codes SET used_at = now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id', [userId, hashCode(code)])
  return rows.length === 1
}
