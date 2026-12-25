import { get, post } from './api.js'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const current = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null
const toBytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

export async function pushState() {
  const { key } = await get('/notifications/push/key')
  if (!key) return { key: null, on: false }
  return { key, on: Boolean(await current()) && Notification.permission === 'granted' }
}

export async function enablePush(key) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Your browser blocked notifications. Allow them for this site, then try again.')
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) })
  await post('/notifications/push/subscribe', sub.toJSON())
}

// Also used at sign-out, so the next person on this device does not get this account's notifications.
export async function disablePush() {
  if (!pushSupported()) return
  const sub = await current()
  if (!sub) return
  await post('/notifications/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {})
  await sub.unsubscribe()
}
