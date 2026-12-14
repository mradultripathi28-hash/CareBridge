# Redis, shared rate limits and background jobs: Phase 7

**Status:** implemented. The no-Redis and Redis-down paths are tested locally (7 checks). The checks that need a **real Redis**
(`server/test/redis.test.js`: shared limits, shared lockout, de-duplication, retries, failed-job list, drain) are written but
**were not run on the development machine, which has no Redis**. They run in CI against a Redis 7 service. Treat Redis behaviour as unverified until that job is green.

## What uses Redis (`REDIS_URL`)
| Feature | With Redis | Without Redis, or Redis down |
|---|---|---|
| Rate limits (auth, reset, payments, assistant) | one shared fixed-window counter (atomic Lua) | per-process sliding window |
| Sign-in lockout (5 failures, 15 min) | shared across instances | per-process; kept locally even with Redis, so an outage still locks |
| Jobs | BullMQ: retries (5, exponential), de-duplication by `jobId`, failed-job retention | run inline once, no retry |
| Recurring jobs | BullMQ job schedulers (hourly reminders, 5-minute payment-attempt expiry) | hourly in-process timer (dev only) |

Redis keys hold hashes, never IPs or e-mail addresses, and job logs never print payloads. After a Redis error the app
stops calling it for 10 seconds, so requests are not slowed by timeouts.

## Running jobs
- **Docker/VM:** `docker compose up` starts `redis` and a `worker` (`node src/worker.js`). Scale workers by running more.
- **Single process:** `WORKER_EMBEDDED=1` runs a worker inside the API.
- **Serverless (Vercel):** functions cannot host a worker. Set `CRON_SECRET` (24+ chars) and have a scheduler call
  `GET /api/internal/drain` with `Authorization: Bearer <CRON_SECRET>`. Each call queues the due periodic jobs (once per time bucket),
  runs a short-lived worker until the queue is idle or `DRAIN_MAX_MS` (20 s) passes, and stops. It also works without Redis (runs the periodic jobs inline), which is how to get reminders on Vercel before adding Redis. Vercel Hobby only allows daily crons, so reminders are then sent once a day.
  Use a hosted Redis with TLS (`rediss://`) and `noeviction`, for example Upstash or Redis Cloud. Not configured in `vercel.json` yet.

## Adding a job
Register an idempotent handler in `server/src/jobs.js` (`register('name', async (data) => ...)`), then `enqueue('name', data, { jobId })`.
Phases 2 and 5 use this for e-mail, SMS and claim sync.

## Monitoring
Admin → **System**: Redis status and latency, which limiter/job mode is live, queue counts, and the last failed jobs (name, attempts, reason). API: `GET /api/admin/system`.

## Not done
- No queue UI for retrying or deleting failed jobs (use `redis-cli` or BullMQ tooling).
- Job payloads are not encrypted in Redis; keep personal data out of them (store ids).
- Redis is a single instance in compose; use a managed, persistent Redis in production.
