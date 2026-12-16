// E-mail (Resend) and SMS (MSG91): outbox, consent, de-duplication, retries, delivery webhooks, admin view.
// The providers' HTTP APIs are replaced by a local stub; webhook signatures use real HMACs.
import './setup.js'
import http from 'node:http'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'

delete process.env.REDIS_URL // jobs run inline here; the retry logic is exercised by calling the handler directly
const calls = { resend: [], msg91: [] }
let resendMode = 'ok', seq = 0
const stub = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
    if (req.url === '/emails') {
      calls.resend.push({ auth: req.headers.authorization, idem: req.headers['idempotency-key'], body })
      if (resendMode === '500') return send(500, { message: 'server error' })
      if (resendMode === '422') return send(422, { message: 'invalid to address' })
      return send(200, { id: `re_${++seq}` })
    }
    if (req.url === '/api/v5/flow') {
      calls.msg91.push({ authkey: req.headers.authkey, body })
      return send(200, { type: 'success', message: 'req_abc' })
    }
    send(404, {})
  })
})
await new Promise((ok) => stub.listen(0, '127.0.0.1', ok))
const STUB = `http://127.0.0.1:${stub.address().port}`
const WH_SECRET = 'whsec_' + Buffer.from('webhook-secret-for-tests-32-bytes!').toString('base64')
Object.assign(process.env, {
  EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key', EMAIL_FROM: 'CareBridge <noreply@example.test>', RESEND_API_BASE: STUB, RESEND_WEBHOOK_SECRET: WH_SECRET,
  SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'msg91_test_key', MSG91_API_BASE: STUB, SMS_TEMPLATE_REMINDER: 'tpl_rem', SMS_TEMPLATE_BILLING: 'tpl_bill',
})

const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const { notify } = await import('../src/services.js')
const { handlers } = await import('../src/queue.js')
await import('../src/jobs.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
const seen = []
async function call(method, path, body, token, headers = {}) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text(); seen.push(text)
  return { status: res.status, body: (() => { try { return JSON.parse(text) } catch { return null } })() }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token
const row = async (id) => (await query('SELECT * FROM message_outbox WHERE id=$1', [id]))[0]
const last = async (channel) => (await query('SELECT * FROM message_outbox WHERE channel=$1 ORDER BY id DESC LIMIT 1', [channel]))[0]
const svix = (id, payload, { ts = Math.floor(Date.now() / 1000), secret = WH_SECRET } = {}) => {
  const raw = JSON.stringify(payload)
  const sig = createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(`${id}.${ts}.${raw}`).digest('base64')
  return { raw, headers: { 'Content-Type': 'application/json', 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': `v1,${sig}` } }
}
const hook = async (id, payload, opts) => {
  const { raw, headers } = svix(id, payload, opts)
  const res = await fetch(base + '/webhooks/resend', { method: 'POST', headers, body: raw })
  return { status: res.status, body: await res.json().catch(() => null) }
}
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }

try {
  const patient = await login('patient@carebridge.test'), admin = await login('admin@carebridge.test')
  const pid = (await call('GET', '/auth/me', null, patient)).body.user.id

  // ---- e-mail through the outbox ----
  await notify(pid, 'general', 'Hello <b>there</b>', 'Test body & more')
  const e1 = await last('email')
  assert.equal(e1.status, 'sent'); assert.equal(e1.provider, 'resend'); assert.equal(e1.provider_message_id, 're_1'); assert.equal(e1.attempts, 1)
  const c1 = calls.resend[0]
  assert.equal(c1.auth, 'Bearer re_test_key'); assert.equal(c1.idem, `carebridge-msg-${e1.id}`)
  assert.deepEqual(c1.body.to, ['patient@carebridge.test']); assert.equal(c1.body.from, 'CareBridge <noreply@example.test>')
  assert.ok(c1.body.html.includes('&lt;b&gt;there&lt;/b&gt;') && !c1.body.html.includes('<b>there'), 'user text is HTML-escaped')
  assert.ok(c1.body.text.includes('Test body & more') && c1.body.text.includes('Notifications'))
  assert.equal((await query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND title LIKE $2', [pid, 'Hello%']))[0].n, 1)
  assert.equal((await query(`SELECT count(*)::int AS n FROM message_outbox WHERE channel='sms'`))[0].n, 0)
  t('a notification is stored in-app and e-mailed through Resend (authenticated, idempotency key, escaped HTML)')

  // ---- SMS is opt-in ----
  const reminder = { template: 'reminder', vars: ['Dr Rao', '10:00'] }
  await notify(pid, 'reminder', 'Appointment tomorrow', 'With Dr Rao at 10:00.', { sms: reminder, dedupeKey: 'rem-a' })
  const s0 = await last('sms')
  assert.equal(s0.status, 'skipped'); assert.equal(s0.skip_reason, 'no_consent'); assert.equal(calls.msg91.length, 0)
  const nophone = (await call('POST', '/auth/register', { name: 'No Phone', email: 'nophone@x.test', password: 'Passw0rd99' })).body.token
  assert.equal((await call('PUT', '/notifications/preferences', { sms: true }, nophone)).status, 400)            // no phone on file
  assert.equal((await call('PUT', '/notifications/preferences', { sms: 'yes' }, patient)).status, 400)
  assert.equal((await call('PUT', '/auth/profile', { phone: '98765 43210' }, patient)).status, 200)
  const on = await call('PUT', '/notifications/preferences', { sms: true }, patient)
  assert.equal(on.body.sms, true); assert.ok(on.body.smsConsentAt); assert.equal(on.body.hasPhone, true)
  await notify(pid, 'reminder', 'Appointment tomorrow', 'With Dr Rao at 10:00.', { sms: reminder, dedupeKey: 'rem-b' })
  const s1 = await last('sms')
  assert.equal(s1.status, 'sent'); assert.equal(s1.provider, 'msg91')
  const m = calls.msg91[0]
  assert.equal(m.authkey, 'msg91_test_key'); assert.equal(m.body.template_id, 'tpl_rem')
  assert.deepEqual(m.body.recipients[0], { mobiles: '919876543210', var1: 'Dr Rao', var2: '10:00' })
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='consent_sms_granted' AND user_id=$1`, [pid])).length)
  assert.equal((await call('PUT', '/notifications/preferences', { sms: false }, patient)).body.sms, false)
  await notify(pid, 'reminder', 'x', 'y', { sms: reminder, dedupeKey: 'rem-c' })
  assert.equal((await last('sms')).skip_reason, 'no_consent'); assert.equal(calls.msg91.length, 1)
  await call('PUT', '/notifications/preferences', { sms: true }, patient)
  await notify(pid, 'reminder', 'x', 'y', { sms: { template: 'nope', vars: [] }, dedupeKey: 'rem-d' })
  assert.equal((await last('sms')).skip_reason, 'no_sms_template')
  t('SMS needs a phone number and explicit consent (time recorded, revocable); only DLT template ids and variables are sent')

  // ---- de-duplication ----
  const before = calls.resend.length
  await notify(pid, 'general', 'Once', 'only', { dedupeKey: 'dup-1' }); await notify(pid, 'general', 'Once', 'only', { dedupeKey: 'dup-1' })
  assert.equal(calls.resend.length - before, 1)
  assert.equal((await query(`SELECT count(*)::int AS n FROM message_outbox WHERE dedupe_key='dup-1:email'`))[0].n, 1)
  t('the same dedupe key never sends twice')

  // ---- preferences and security mail ----
  assert.equal((await call('PUT', '/notifications/preferences', { email: false }, patient)).body.email, false)
  const b2 = calls.resend.length
  await notify(pid, 'general', 'Muted', 'should not mail')
  assert.equal((await last('email')).skip_reason, 'opted_out'); assert.equal(calls.resend.length, b2)
  assert.equal((await call('POST', '/auth/forgot-password', { email: 'patient@carebridge.test' })).status, 200)
  assert.equal(calls.resend.length, b2 + 1)
  const reset = calls.resend.at(-1).body
  assert.equal(reset.subject, 'Reset your CareBridge password'); assert.match(reset.text, /reset-password\?token=[0-9a-f]{64}/)
  const sec = await last('email')
  assert.equal(sec.template, 'security'); assert.equal(sec.status, 'sent'); assert.equal(sec.payload, null)
  assert.equal((await query(`SELECT count(*)::int AS n FROM message_outbox WHERE payload::text LIKE '%token=%' OR last_error LIKE '%token=%'`))[0].n, 0)
  await call('PUT', '/notifications/preferences', { email: true }, patient)
  t('opting out stops notification e-mail but not password-reset e-mail; reset links are never stored in the outbox')

  process.env.EMAIL_PROVIDER = ''
  await notify(pid, 'general', 'No provider', 'x')
  const np = await last('email')
  assert.equal(np.status, 'skipped'); assert.equal(np.skip_reason, 'provider_not_configured')
  process.env.EMAIL_PROVIDER = 'resend'
  t('with no provider configured a message is recorded as skipped, never as sent')

  // ---- retries ----
  const mk = async () => (await query(`INSERT INTO message_outbox (user_id,channel,category,template,payload) VALUES ($1,'email','general','notification',$2) RETURNING id`, [pid, JSON.stringify({ title: 'R', body: 'b' })]))[0].id
  const run = (id, attemptsMade, attempts = 3) => handlers['message.send']({ id }, { attemptsMade, opts: { attempts } })
  const r1 = await mk()
  resendMode = '500'
  await assert.rejects(() => run(r1, 0), /resend responded 500/)
  let x = await row(r1); assert.equal(x.status, 'queued'); assert.equal(x.attempts, 1); assert.match(x.last_error, /500/)
  await assert.rejects(() => run(r1, 1), /500/)
  assert.equal((await row(r1)).attempts, 2)
  resendMode = 'ok'
  assert.deepEqual(await run(r1, 2), { sent: true })
  x = await row(r1); assert.equal(x.status, 'sent'); assert.equal(x.attempts, 3); assert.equal(x.last_error, null)
  assert.deepEqual(await run(r1, 3), { noop: true })                                          // finished rows are never sent again
  const r2 = await mk(); resendMode = '500'
  await assert.rejects(() => run(r2, 2), (e) => e.name === 'UnrecoverableError')
  assert.equal((await row(r2)).status, 'failed')                                              // last attempt gives up
  const r3 = await mk(); resendMode = '422'; const n3 = calls.resend.length
  await assert.rejects(() => run(r3, 0), (e) => e.name === 'UnrecoverableError')
  assert.equal((await row(r3)).status, 'failed'); assert.equal(calls.resend.length - n3, 1)   // a bad address is not retried
  t('temporary provider errors are retried then succeed or give up; permanent errors fail at once; finished messages are never re-sent')

  // ---- admin view and retry ----
  assert.equal((await call('GET', '/admin/messages')).status, 401)
  assert.equal((await call('GET', '/admin/messages', null, patient)).status, 403)
  const list = await call('GET', '/admin/messages?status=failed', null, admin)
  assert.equal(list.status, 200); assert.ok(list.body.items.length >= 2); assert.ok(list.body.counts.sent >= 3)
  assert.deepEqual(list.body.providers, { email: 'resend', sms: 'msg91' })
  for (const it of list.body.items) assert.ok(!('email' in it) && !('phone' in it) && !('payload' in it) && !('to' in it), 'no addresses or text')
  assert.equal((await call('GET', '/admin/messages?status=bogus', null, admin)).status, 400)
  resendMode = 'ok'
  assert.equal((await call('POST', `/admin/messages/${r3}/retry`, {}, admin)).status, 200)
  assert.equal((await row(r3)).status, 'sent')
  assert.equal((await call('POST', `/admin/messages/${r3}/retry`, {}, admin)).status, 409)    // already sent
  const sid = (await query(`INSERT INTO message_outbox (user_id,channel,category,template,status) VALUES ($1,'email','security','security','failed') RETURNING id`, [pid]))[0].id
  assert.equal((await call('POST', `/admin/messages/${sid}/retry`, {}, admin)).status, 409)   // reset links cannot be rebuilt
  assert.equal((await call('POST', `/admin/messages/${r3}/retry`, {}, patient)).status, 403)
  t('admin outbox: admin-only, no addresses or text, failed messages can be re-queued, reset mail cannot')

  // ---- delivery webhook ----
  const evt = (type, id) => ({ type, data: { email_id: id } })
  assert.equal((await fetch(base + '/webhooks/resend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
  assert.equal((await hook('msg_1', evt('email.delivered', 're_1'), { secret: 'whsec_' + Buffer.from('another-secret-another-secret!!').toString('base64') })).status, 401)
  assert.equal((await hook('msg_2', evt('email.delivered', 're_1'), { ts: Math.floor(Date.now() / 1000) - 3600 })).status, 401)   // stale timestamp
  assert.equal((await row(e1.id)).status, 'sent')
  const d = await hook('msg_3', evt('email.delivered', 're_1'))
  assert.equal(d.body.outcome, 'delivered'); assert.equal((await row(e1.id)).status, 'delivered')
  assert.equal((await hook('msg_3', evt('email.delivered', 're_1'))).body.duplicate, true)
  assert.equal((await hook('msg_4', evt('email.delivered', 're_unknown'))).body.outcome, 'unknown_message')
  assert.equal((await hook('msg_5', evt('email.delivery_delayed', 're_1'))).body.outcome, 'ignored')
  const target = (await query(`SELECT provider_message_id AS p FROM message_outbox WHERE id=$1`, [r1]))[0].p
  assert.equal((await hook('msg_6', evt('email.bounced', target))).body.outcome, 'bounced')
  assert.equal((await row(r1)).status, 'bounced')
  await hook('msg_7', evt('email.delivered', target))
  assert.equal((await row(r1)).status, 'bounced')                                              // a late "delivered" cannot undo a bounce
  const sup = await call('GET', '/notifications/preferences', null, patient)
  assert.equal(sup.body.emailSuppressed, 'bounced'); assert.equal(sup.body.email, false)
  const nb = calls.resend.length
  await notify(pid, 'general', 'After bounce', 'x')
  assert.equal((await last('email')).skip_reason, 'suppressed_bounced'); assert.equal(calls.resend.length, nb)
  assert.equal((await call('PUT', '/notifications/preferences', { email: true }, patient)).status, 409)
  const keep = process.env.RESEND_WEBHOOK_SECRET; delete process.env.RESEND_WEBHOOK_SECRET
  assert.equal((await hook('msg_8', evt('email.delivered', 're_1'))).status, 404)             // disabled without a secret
  process.env.RESEND_WEBHOOK_SECRET = keep
  t('Resend webhook: signature and freshness enforced, replays ignored, delivered/bounced tracked, bounces suppress further mail')

  for (const text of seen) assert.ok(!text.includes('re_test_key') && !text.includes('msg91_test_key') && !text.includes(WH_SECRET), 'a secret leaked into a response')
  t('no provider key or secret appears in any API response')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); stub.close(); process.exit(process.exitCode ?? 0) }
