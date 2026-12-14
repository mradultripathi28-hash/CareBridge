import { Router } from 'express'
import { wrap, auth } from '../util.js'
import { pingRedis, hasRedis, redisDown } from '../redis.js'
import { queueStats } from '../queue.js'

// Admin-only operational status: Redis, which limiter/queue mode is active, queue depth and recent failures.
const r = Router()
r.get('/', auth('admin'), wrap(async (_req, res) => {
  const redis = await pingRedis()
  let queue = null
  if (redis.status === 'ok') queue = await queueStats().catch(() => null)
  res.json({
    redis,
    rateLimiting: hasRedis() && !redisDown() && redis.status === 'ok' ? 'shared (redis)' : 'per-instance (memory)',
    jobs: hasRedis() ? (redis.status === 'ok' ? 'redis (bullmq)' : 'redis unreachable, running inline') : 'inline (no redis)',
    queue,
  })
}))
export default r
