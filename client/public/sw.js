// Shows push notifications and opens the app when one is clicked. It caches nothing.
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {}
  event.waitUntil(self.registration.showNotification(data.title || 'CareBridge', { body: data.body || '', icon: '/apple-touch-icon.png', badge: '/favicon-32.png' }))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((open) => (open.length ? open[0].focus() : clients.openWindow('/'))))
})
