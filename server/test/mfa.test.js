// Two-step sign-in: RFC vectors, enrolment, login, replay protection, recovery codes, required roles, admin reset.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const mfa = await import('../src/mfa.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(m, p, b, tk) {
  const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) }
}
const pw = (email) => call('POST', '/auth/login', { email, password: 'Demo@1234' })
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
// Codes are checked within +/-1 step; use the *next* step for a "new" code after one was consumed.
const next = (secret, k = 1) => mfa.totp(secret, Date.now() + k * 30000)
try {
  // ---- RFC 6238 / 4226 vectors ----
  const rfc = mfa.base32(Buffer.from('12345678901234567890'))
  assert.equal(mfa.totp(rfc, 59000, 8), '94287082'); assert.equal(mfa.totp(rfc, 1111111109000, 8), '07081804'); assert.equal(mfa.totp(rfc, 20000000000000, 8), '65353130')
  assert.equal(mfa.hotp(Buffer.from('12345678901234567890'), 0), '755224')                                       // RFC 4226 appendix D
  assert.deepEqual([...mfa.fromBase32(mfa.base32(Buffer.from('hello world')))], [...Buffer.from('hello world')])
  assert.equal(mfa.verifyTotp(rfc, mfa.totp(rfc, 59000), 0, 59000), 1)
  assert.equal(mfa.verifyTotp(rfc, mfa.totp(rfc, 59000), 1, 59000), null)                                         // same step again is refused
  assert.equal(mfa.verifyTotp(rfc, '123456', 0, 59000), null); assert.equal(mfa.verifyTotp(rfc, 'abcdef', 0, 59000), null)
  assert.equal(mfa.open(mfa.seal('s3cret')), 's3cret'); assert.notEqual(mfa.seal('s3cret'), mfa.seal('s3cret'))
  t('TOTP matches the RFC 6238 and RFC 4226 test vectors; replays and malformed codes are rejected; secrets seal and open')

  // ---- enrol ----
  const first = (await pw('doctor@carebridge.test')).body
  assert.ok(first.token && !first.mfaRequired); assert.equal(first.user.mfa.enabled, false)
  const tk = first.token
  assert.equal((await call('GET', '/auth/mfa', null)).status, 401)
  assert.equal((await call('POST', '/auth/mfa/setup', { password: 'wrong' }, tk)).status, 400)
  const setup = (await call('POST', '/auth/mfa/setup', { password: 'Demo@1234' }, tk)).body
  assert.match(setup.otpauth, /^otpauth:\/\/totp\/CareBridge:doctor%40carebridge\.test\?secret=[A-Z2-7]+&issuer=CareBridge/)
  const stored = (await query(`SELECT secret_enc, enabled FROM user_mfa`))[0]
  assert.equal(stored.enabled, false); assert.ok(!stored.secret_enc.includes(setup.secret))                       // encrypted at rest
  assert.equal((await pw('doctor@carebridge.test')).body.mfaRequired, undefined)                                  // not on until confirmed
  assert.equal((await call('POST', '/auth/mfa/enable', { code: '000000' }, tk)).status, 400)
  const en = (await call('POST', '/auth/mfa/enable', { code: mfa.totp(setup.secret) }, tk)).body
  assert.equal(en.recoveryCodes.length, 10); assert.ok(en.recoveryCodes.every((c) => /^[A-Z2-9]{5}-[A-Z2-9]{5}$/.test(c)))
  const hashes = (await query('SELECT code_hash FROM mfa_recovery_codes')).map((r) => r.code_hash)
  assert.ok(!hashes.some((h) => en.recoveryCodes.join().includes(h)))                                             // only hashes stored
  assert.equal((await call('POST', '/auth/mfa/setup', { password: 'Demo@1234' }, en.token)).status, 409)
  t('enrolment needs the password, stays off until a valid code is confirmed, stores the secret encrypted and recovery codes hashed')

  // ---- sign in with two steps ----
  const step1 = (await pw('doctor@carebridge.test')).body
  assert.equal(step1.mfaRequired, true); assert.ok(step1.mfaToken); assert.equal(step1.token, undefined)
  assert.equal((await call('GET', '/auth/me', null, step1.mfaToken)).status, 401)                                // half-finished token opens nothing
  assert.equal((await call('GET', '/doctor/appointments', null, step1.mfaToken)).status, 401)
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: 'junk', code: '123456' })).status, 401)
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: step1.mfaToken, code: '000000' })).status, 401)
  const good = next(setup.secret)
  const done = await call('POST', '/auth/mfa/login', { mfaToken: step1.mfaToken, code: good })
  assert.equal(done.status, 200); assert.equal(done.body.user.role, 'doctor'); assert.equal((await call('GET', '/doctor/appointments', null, done.body.token)).status, 200)
  const again = (await pw('doctor@carebridge.test')).body
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: again.mfaToken, code: good })).status, 401)    // the same code cannot be used twice
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: again.mfaToken, code: next(setup.secret, 2) })).status, 401) // too far ahead is not accepted
  t('password alone gives only a 5-minute step token that opens nothing; the code finishes sign-in; a used code is refused')

  // ---- recovery codes ----
  const rc = en.recoveryCodes[0]
  const s3 = (await pw('doctor@carebridge.test')).body
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: s3.mfaToken, recoveryCode: 'AAAAA-AAAAA' })).status, 401)
  const viaRc = await call('POST', '/auth/mfa/login', { mfaToken: s3.mfaToken, recoveryCode: rc.toLowerCase().replace('-', ' ') })
  assert.equal(viaRc.status, 200)
  const s4 = (await pw('doctor@carebridge.test')).body
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: s4.mfaToken, recoveryCode: rc })).status, 401)  // single use
  assert.equal((await call('GET', '/auth/mfa', null, viaRc.body.token)).body.recoveryCodesLeft, 9)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='mfa_recovery_used'`)).length && (await query(`SELECT 1 FROM audit_log WHERE action='mfa_failed'`)).length)
  t('recovery codes work once, case/space-insensitively, and are audited')

  // ---- lockout applies to the second step ----
  const l = (await pw('lab@carebridge.test')).body.token
  const ls = (await call('POST', '/auth/mfa/setup', { password: 'Demo@1234' }, l)).body
  await call('POST', '/auth/mfa/enable', { code: mfa.totp(ls.secret) }, l)
  const lt = (await pw('lab@carebridge.test')).body.mfaToken
  let last
  for (let i = 0; i < 6; i++) last = (await call('POST', '/auth/mfa/login', { mfaToken: lt, code: '111111' })).status
  assert.equal(last, 429)
  assert.equal((await call('POST', '/auth/mfa/login', { mfaToken: lt, code: next(ls.secret) })).status, 429)      // even the right code, while locked
  t('repeated wrong codes lock the second step out like wrong passwords')

  // ---- turning off, new codes ----
  const tk2 = viaRc.body.token
  assert.equal((await call('POST', '/auth/mfa/disable', { password: 'Demo@1234', code: '000000' }, tk2)).status, 401)
  await query('UPDATE user_mfa SET last_step = 0')                                                              // as if 30 s passed
  const regen = await call('POST', '/auth/mfa/recovery-codes', { password: 'Demo@1234', code: next(setup.secret, 1) }, tk2)
  assert.equal(regen.status, 200); assert.equal(regen.body.recoveryCodes.length, 10)
  assert.equal((await query('SELECT count(*)::int AS n FROM mfa_recovery_codes WHERE user_id=(SELECT id FROM users WHERE email=$1)', ['doctor@carebridge.test']))[0].n, 10)
  assert.equal((await call('POST', '/auth/mfa/disable', { password: 'Demo@1234', recoveryCode: regen.body.recoveryCodes[0] }, tk2)).status, 200)
  assert.equal((await pw('doctor@carebridge.test')).body.mfaRequired, undefined)
  t('regenerating codes and turning two-step off both need password plus a valid code')

  // ---- required roles + admin reset ----
  process.env.MFA_REQUIRED_ROLES = 'admin,pharmacist'
  const adm = (await pw('admin@carebridge.test')).body.token
  const blocked = await call('GET', '/admin/stats', null, adm)
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'mfa_setup_required')
  assert.equal((await call('GET', '/auth/mfa', null, adm)).body.required, true)                                  // setup endpoints stay reachable
  const as = (await call('POST', '/auth/mfa/setup', { password: 'Demo@1234' }, adm)).body
  const aen = (await call('POST', '/auth/mfa/enable', { code: mfa.totp(as.secret) }, adm)).body
  assert.equal((await call('GET', '/admin/stats', null, aen.token)).status, 200)
  assert.equal((await call('POST', '/auth/mfa/disable', { password: 'Demo@1234', code: next(as.secret) }, aen.token)).status, 403)
  assert.equal((await call('GET', '/doctor/appointments', null, (await pw('doctor@carebridge.test')).body.token)).status, 200) // other roles unaffected
  const lu = (await query(`SELECT id FROM users WHERE email='lab@carebridge.test'`))[0].id
  assert.equal((await call('POST', `/admin/users/${lu}/mfa-reset`, {}, (await pw('patient@carebridge.test')).body.token)).status, 403)
  const me = (await query(`SELECT id FROM users WHERE email='admin@carebridge.test'`))[0].id
  assert.equal((await call('POST', `/admin/users/${me}/mfa-reset`, {}, aen.token)).status, 400)
  assert.equal((await call('POST', `/admin/users/${lu}/mfa-reset`, {}, aen.token)).status, 200)
  assert.equal((await call('POST', `/admin/users/${lu}/mfa-reset`, {}, aen.token)).status, 409)
  assert.equal((await pw('lab@carebridge.test')).body.mfaRequired, undefined)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='mfa_reset'`)).length); assert.ok((await query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE 'Two-step%'`, [lu])).length)
  delete process.env.MFA_REQUIRED_ROLES
  t('a role can be required to use two-step (blocked until set up, cannot turn it off); admins can reset a colleague, audited and notified')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
