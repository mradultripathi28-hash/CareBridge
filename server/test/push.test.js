// Browser push: subscription rules, what is sent, and clean-up. Nothing leaves the machine.
import './setup.js'
import assert from 'node:assert/strict'
import { generateVAPIDKeys } from 'web-push'
delete process.env.REDIS_URL
const keys = generateVAPIDKeys()           // throwaway keys made for this run
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const { notify } = await import('../src/services.js')
const { transport } = await import('../src/messaging/push.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(m, p, b, tk) {
  const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) }
}
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
const sent = []
let fail = null
transport.send = async (sub, payload) => { if (fail) throw Object.assign(new Error('gone'), { statusCode: fail }); sent.push({ sub, payload: JSON.parse(payload) }) }
const sub = (n, host = 'fcm.googleapis.com') => ({ endpoint: `https://${host}/fcm/send/device-${n}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } })
const count = async () => (await query('SELECT count(*)::int AS n FROM push_subscriptions'))[0].n
try {
  const patient = await login('patient@carebridge.test'), doctor = await login('doctor@carebridge.test')
  const uid = (await query(`SELECT id FROM users WHERE email='patient@carebridge.test'`))[0].id

  assert.equal((await call('GET', '/notifications/push/key')).status, 401)
  assert.equal((await call('GET', '/notifications/push/key', null, patient)).body.key, null)
  assert.equal((await call('POST', '/notifications/push/subscribe', sub(1), patient)).status, 409)
  t('push needs sign-in and stays off until VAPID keys are set')

  process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com:8443/x', 'https://evil.test/x'])
    assert.equal((await call('POST', '/notifications/push/subscribe', { ...sub(1), endpoint: bad }, patient)).status, 400, bad)
  assert.equal((await call('POST', '/notifications/push/subscribe', sub(1), patient)).status, 201)
  assert.equal((await call('POST', '/notifications/push/subscribe', sub(1), patient)).status, 201)
  assert.equal(await count(), 1)
  t('only real push services are accepted, and one device is stored once')

  await notify(uid, 'lab', 'Lab report ready', 'Your HIV result is available.')
  assert.equal(sent.length, 1); assert.equal(sent[0].payload.title, 'Lab report ready')
  assert.ok(!JSON.stringify(sent[0].payload).includes('HIV'))
  t('a notification is pushed with its title only')

  await call('POST', '/notifications/push/unsubscribe', { endpoint: sub(1).endpoint }, doctor)
  assert.equal(await count(), 1)                                        // someone else cannot remove it
  await call('POST', '/notifications/push/subscribe', sub(1), doctor)   // same browser, another account
  sent.length = 0; await notify(uid, 'lab', 'Lab report ready'); assert.equal(sent.length, 0)
  await call('POST', '/notifications/push/unsubscribe', { endpoint: sub(1).endpoint }, doctor)
  assert.equal(await count(), 0)
  t('a subscription follows the signed-in account and only its owner can remove it')

  await call('POST', '/notifications/push/subscribe', sub(2), patient)
  fail = 410; await notify(uid, 'lab', 'Lab report ready')
  assert.equal(await count(), 0)
  t('subscriptions the browser has dropped are deleted')

  console.log(`\n${passed} checks passed`)
} finally { server.close() }
process.exit(0)
