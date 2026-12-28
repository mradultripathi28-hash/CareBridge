import express from 'express'
import cors from 'cors'
import authRoutes from './routes/auth.js'
import mfaRoutes from './routes/mfa.js'
import publicRoutes from './routes/public.js'
import apptRoutes from './routes/appointments.js'
import doctorRoutes from './routes/doctor.js'
import adminRoutes from './routes/admin.js'
import receptionRoutes from './routes/reception.js'
import recordRoutes from './routes/records.js'
import labRoutes from './routes/lab.js'
import billingRoutes from './routes/billing.js'
import notificationRoutes from './routes/notifications.js'
import reportRoutes from './routes/reports.js'
import pharmacyRoutes from './routes/pharmacy.js'
import insuranceRoutes from './routes/insurance.js'
import assistantRoutes from './routes/assistant.js'
import webhookRoutes from './routes/webhooks.js'
import internalRoutes from './routes/internal.js'
import systemRoutes from './routes/system.js'
import messageRoutes from './routes/messages.js'
import privacyRoutes from './routes/privacy.js'
import patientRoutes from './routes/patient.js'
import { securityHeaders, requestLog } from './security.js'
import { one } from './db.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY) // behind a load balancer, so req.ip is the real client
  app.use(requestLog)
  app.use(securityHeaders)
  app.use(cors({ origin: process.env.CLIENT_ORIGIN ?? /^http:\/\/localhost:\d+$/ }))
  app.use(express.json({ limit: '3mb', verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = buf } })) // lab files arrive as base64 (max 1.5 MB decoded)
  app.get('/health', async (_req, res) => {
    try { await one('SELECT 1'); res.json({ ok: true }) } catch { res.status(503).json({ ok: false }) }
  })
  app.use('/api/webhooks', webhookRoutes)
  app.use('/api/internal', internalRoutes)
  app.use('/api/admin/system', systemRoutes)
  app.use('/api/admin/messages', messageRoutes)
  app.use('/api/privacy', privacyRoutes)
  app.use('/api/patient', patientRoutes)
  app.use('/api/auth/mfa', mfaRoutes)
  app.use('/api/auth', authRoutes)
  app.use('/api/lab', labRoutes)
  app.use('/api/billing', billingRoutes)
  app.use('/api/notifications', notificationRoutes)
  app.use('/api/admin/reports', reportRoutes)
  app.use('/api/pharmacy', pharmacyRoutes)
  app.use('/api/insurance', insuranceRoutes)
  app.use('/api/assistant', assistantRoutes)
  app.use('/api', recordRoutes)
  app.use('/api/appointments', apptRoutes)
  app.use('/api/doctor', doctorRoutes)
  app.use('/api/admin', adminRoutes)
  app.use('/api/reception', receptionRoutes)
  app.use('/api', publicRoutes)
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }))
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.status) return res.status(err.status).json(err.code ? { error: err.message, code: err.code } : { error: err.message })
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' })
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' })
    console.error(`[${_req.id}]`, err)
    res.status(500).json({ error: 'Something went wrong' })
  })
  return app
}
