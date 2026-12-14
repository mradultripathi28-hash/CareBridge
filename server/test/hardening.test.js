// Production-hardening tests: config checks, headers, lockout, rate limiter, password reset, session invalidation.
import './setup.js'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { seed } from '../src/seed.js'
import { validateConfig } from '../src/config.js'
import { rateLimit } from '../src/security.js'
import { mailer } from '../src/services.js'
import { query } from '../src/db.js'

await seed()
const server = createApp().listen(0)
const root = `http://localhost:${server.address().port}`
const base = root + '/api'

async function call(method, path, body, token, raw) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  })
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) }
}
let passed = 0
const t = (name) => { passed++; console.log('  ok -', name) }
const sent = []
mailer.send = async (to, subject, text) => { sent.push({ to, subject, text }) }
const tokenFrom = (m) => m.text.match(/token=([0-9a-f]{64})/)[1]

try {
  // --- configuration ---
  assert.deepEqual(validateConfig({ NODE_ENV: 'development' }), [])
  const bad = validateConfig({ NODE_ENV: 'production' })
  assert.ok(bad.some((p) => p.includes('JWT_SECRET')) && bad.some((p) => p.includes('CLIENT_ORIGIN')) && bad.some((p) => p.includes('DATABASE_URL')) && bad.some((p) => p.includes('PAYMENT_PROVIDER')))
  assert.ok(validateConfig({ NODE_ENV: 'production', JWT_SECRET: 'dev-only-secret-change-me', CLIENT_ORIGIN: 'https://x.test', DATABASE_URL: 'postgres://x', PAYMENT_PROVIDER: 'razorpay' }).some((p) => p.includes('JWT_SECRET')))
  assert.deepEqual(validateConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), CLIENT_ORIGIN: 'https://x.test', DATABASE_URL: 'postgres://x', PAYMENT_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w' }), [])
  assert.equal(validateConfig({ PAYMENT_PROVIDER: 'razorpay' }).length, 3) // keys required whenever Razorpay is selected
  assert.deepEqual(validateConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), CLIENT_ORIGIN: 'https://x.test', DATABASE_URL: 'postgres://x', ALLOW_MOCK_PAYMENTS: '1' }), [])
  t('production refuses weak/missing secrets, origin, database and mock payments (unless staging flag)')

  // --- headers, health, error handling ---
  const h = await fetch(root + '/health')
  assert.equal(h.status, 200)
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(h.headers.get('x-frame-options'), 'DENY')
  assert.equal(h.headers.get('x-powered-by'), null)
  assert.ok(h.headers.get('x-request-id'))
  assert.equal(h.headers.get('cache-control'), 'no-store')
  const bj = await call('POST', '/auth/login', null, null, '{bad json')
  assert.equal(bj.status, 400)
  const big = await call('POST', '/auth/login', null, null, JSON.stringify({ x: 'a'.repeat(4 * 1024 * 1024) }))
  assert.equal(big.status, 413)
  t('security headers, request id, health check, clean 400/413 on bad bodies')

  // --- rate limiter unit ---
  const lim = rateLimit({ windowMs: 1000, max: 3 })
  const results = []
  for (let i = 0; i < 5; i++) await lim({ ip: '1.1.1.1' }, { setHeader() {} }, (e) => results.push(e?.status ?? 'ok'))
  assert.deepEqual(results, ['ok', 'ok', 'ok', 429, 429])
  const other = []
  await lim({ ip: '2.2.2.2' }, { setHeader() {} }, (e) => other.push(e?.status ?? 'ok'))
  assert.deepEqual(other, ['ok'])
  t('rate limiter blocks per client after the limit and does not affect others')

  // --- lockout ---
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/auth/login', { email: 'rohan@carebridge.test', password: 'wrong' })).status, 401)
  const locked = await call('POST', '/auth/login', { email: 'rohan@carebridge.test', password: 'Demo@1234' })
  assert.equal(locked.status, 429)
  assert.equal((await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'Demo@1234' })).status, 200)
  t('5 failed sign-ins lock that account+IP only; other accounts unaffected')

  // --- password strength ---
  const weak = await call('POST', '/auth/register', { name: 'A B', email: 'weak@x.test', password: 'password' })
  assert.equal(weak.status, 400)
  assert.equal((await call('POST', '/auth/register', { name: 'A B', email: 'weak@x.test', password: 'x'.repeat(80) + '1a' })).status, 400)
  assert.equal((await call('POST', '/auth/register', { name: 'A B', email: 'ok@x.test', password: 'Passw0rd99' })).status, 201)
  t('password policy: length 8-72 with a letter and a number')

  // --- forgot / reset ---
  const known = await call('POST', '/auth/forgot-password', { email: 'ok@x.test' })
  const unknown = await call('POST', '/auth/forgot-password', { email: 'nobody@x.test' })
  assert.equal(known.status, 200); assert.deepEqual(known.body, unknown.body)
  assert.equal(sent.length, 1)
  const tok = tokenFrom(sent[0])
  const stored = await query('SELECT token_hash FROM password_resets')
  assert.ok(stored.every((r) => r.token_hash !== tok), 'raw token must not be stored')
  t('forgot-password gives an identical reply for unknown emails; token stored only as a hash')

  const oldSession = (await call('POST', '/auth/login', { email: 'ok@x.test', password: 'Passw0rd99' })).body.token
  assert.equal((await call('GET', '/auth/me', null, oldSession)).status, 200)
  assert.equal((await call('POST', '/auth/reset-password', { token: tok, password: 'short' })).status, 400)
  assert.equal((await call('POST', '/auth/reset-password', { token: 'f'.repeat(64), password: 'NewPassw0rd1' })).status, 400)
  await new Promise((r) => setTimeout(r, 1100)) // token iat has 1-second resolution
  assert.equal((await call('POST', '/auth/reset-password', { token: tok, password: 'NewPassw0rd1' })).status, 200)
  assert.equal((await call('POST', '/auth/reset-password', { token: tok, password: 'Another0ne1' })).status, 400)
  assert.equal((await call('POST', '/auth/login', { email: 'ok@x.test', password: 'Passw0rd99' })).status, 401)
  assert.equal((await call('POST', '/auth/login', { email: 'ok@x.test', password: 'NewPassw0rd1' })).status, 200)
  assert.equal((await call('GET', '/auth/me', null, oldSession)).status, 401)
  t('reset: single use, validated, old password and old sessions stop working')

  await call('POST', '/auth/forgot-password', { email: 'ok@x.test' })
  await query(`UPDATE password_resets SET expires_at = now() - interval '1 minute'`)
  assert.equal((await call('POST', '/auth/reset-password', { token: tokenFrom(sent.at(-1)), password: 'Expired0ne1' })).status, 400)
  t('expired reset links are rejected')

  // --- change password ---
  const s1 = (await call('POST', '/auth/login', { email: 'ok@x.test', password: 'NewPassw0rd1' })).body.token
  assert.equal((await call('POST', '/auth/change-password', { current: 'nope', password: 'Changed0ne1' }, s1)).status, 400)
  await new Promise((r) => setTimeout(r, 1100))
  const ch = await call('POST', '/auth/change-password', { current: 'NewPassw0rd1', password: 'Changed0ne1' }, s1)
  assert.equal(ch.status, 200)
  assert.equal((await call('GET', '/auth/me', null, s1)).status, 401)
  assert.equal((await call('GET', '/auth/me', null, ch.body.token)).status, 200)
  t('change-password needs the current password and signs out other sessions')

  // --- live role / account checks ---
  const pTok = (await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'Demo@1234' })).body.token
  assert.equal((await call('GET', '/auth/me', null, pTok)).status, 200)
  await query(`DELETE FROM audit_log WHERE user_id IN (SELECT id FROM users WHERE email = 'ok@x.test')`)
  await query(`DELETE FROM users WHERE email = 'ok@x.test'`)
  assert.equal((await call('GET', '/auth/me', null, ch.body.token)).status, 401)
  t('deleted accounts lose access immediately (tokens are re-checked against the database)')

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('FAILED:', e)
  process.exitCode = 1
} finally {
  server.close()
  process.exit(process.exitCode ?? 0)
}
