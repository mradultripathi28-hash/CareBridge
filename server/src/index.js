import { assertConfig, isProd } from './config.js'
assertConfig()
const { createApp } = await import('./app.js')
const { seed, bootstrapAdmin } = await import('./seed.js')
const { sendReminders } = await import('./services.js')
const { db } = await import('./db.js')

// Demo accounts only in development, or in production when SEED_DEMO=1 is set on purpose (staging).
if (!isProd || process.env.SEED_DEMO === '1') await seed()
else if (await bootstrapAdmin().catch((e) => { console.error('Refusing to start: ' + e.message); process.exit(1) })) console.log('Created the first administrator from ADMIN_EMAIL. Remove ADMIN_PASSWORD from the environment.')


const port = Number(process.env.PORT ?? 4000)
const server = createApp().listen(port, () => console.log(`API listening on http://localhost:${port}`))

// Hourly reminder sweep for tomorrow's appointments (idempotent).
const sweep = () => sendReminders().catch((e) => console.error('reminder sweep failed:', e.message))
sweep()
const timer = setInterval(sweep, 60 * 60 * 1000)
timer.unref()

// Graceful shutdown: stop accepting requests, let in-flight ones finish, close the database.
let closing = false
async function shutdown(sig) {
  if (closing) return
  closing = true
  console.log(`${sig} received, shutting down`)
  clearInterval(timer)
  setTimeout(() => process.exit(1), 10000).unref()
  server.close(async () => { await db.close().catch(() => {}); process.exit(0) })
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e))
