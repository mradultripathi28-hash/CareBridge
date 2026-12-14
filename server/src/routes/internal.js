import { Router } from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import { HttpError, wrap } from '../util.js'
import { drain } from '../queue.js'
import '../jobs.js'

// Called by a scheduler (Vercel Cron sends GET with "Authorization: Bearer $CRON_SECRET"; any cron can use POST).
// Disabled (404) unless CRON_SECRET is set to a long random value.
const r = Router()
const digest = (s) => createHash('sha256').update(String(s)).digest()

r.all('/drain', wrap(async (req, res) => {
  const secret = process.env.CRON_SECRET ?? ''
  if (secret.length < 24) throw new HttpError(404, 'Not found')
  const given = (req.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!timingSafeEqual(digest(given), digest(secret))) throw new HttpError(401, 'Unauthorized')
  res.json(await drain({ maxMs: Number(process.env.DRAIN_MAX_MS ?? 20000) }))
}))

export default r
