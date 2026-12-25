// Browser push notifications (Web Push with VAPID keys). No third-party account is needed: run `npm run vapid`
// once, then set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. Without them push is simply off.
import { sendNotification } from 'web-push'
import { query } from '../db.js'

export const pushPublicKey = () => (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? process.env.VAPID_PUBLIC_KEY : null)

// The server POSTs to the address a browser hands us, so only the real push services are accepted.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/]
export function validEndpoint(endpoint) {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && !u.username && endpoint.length <= 1000 && HOSTS.some((h) => h.test(u.hostname))
  } catch { return false }
}

const subject = () => process.env.VAPID_SUBJECT ?? (process.env.CLIENT_ORIGIN?.startsWith('https://') ? process.env.CLIENT_ORIGIN : 'mailto:no-reply@example.com')

// Replaced by tests so nothing leaves the machine.
export const transport = {
  send: (subscription, payload) => sendNotification(subscription, payload, {
    TTL: 24 * 60 * 60, timeout: 4000,
    vapidDetails: { subject: subject(), publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY },
  }),
}

// Only the title is sent: names, results and amounts stay inside the app, not on a lock screen.
export async function sendPush(userId, title) {
  if (!pushPublicKey()) return
  const subs = await query(`SELECT s.id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id WHERE s.user_id=$1 AND u.active`, [userId])
  const payload = JSON.stringify({ title, body: 'Open CareBridge to see the details.' })
  await Promise.all(subs.map(async (s) => {
    try { await transport.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload) }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await query('DELETE FROM push_subscriptions WHERE id=$1', [s.id]) // the browser dropped it
      else console.error('push failed:', e.statusCode ?? e.message)
    }
  }))
}
