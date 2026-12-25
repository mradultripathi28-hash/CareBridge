# Deploying CareBridge

**Status:** these files were written and checked as far as possible without Docker. Verified: the API starts under production
settings against PostgreSQL from a production-only install (the same install the image performs), refuses unsafe settings, and
creates the first admin. **Not verified:** the Docker images, `docker-compose.yml`, `nginx.conf` and the backup/restore scripts have
never been run (no Docker on the build machine). Do a full dry run on a staging machine before trusting them with patient data.

## CI

`.github/workflows/ci.yml` (at the repository root) runs on pushes to `main` and on pull requests that touch `healthcare-platform/`:
server tests, client build, `npm audit` of production dependencies (fails on high/critical), and a **Docker stack smoke test** that
builds the images, starts the compose stack with throwaway settings, checks nginx, the API, login, security headers and the backup
script. That last job is the first time the Docker files are exercised; if it fails on the first run, read its log output first.

## What you get

`docker-compose.yml` runs three containers:

| Service | What | Published |
|---|---|---|
| `db` | PostgreSQL 16, data in volume `pgdata` | no |
| `server` | the API; lab files in volume `labfiles` | no |
| `web` | nginx serving the React build and proxying `/api` to the server | `WEB_PORT` (default 8080) |

## First deployment

1. Install Docker and Docker Compose on a server. Open only ports 80/443 to the world.
2. `cp .env.example .env` and fill it in: `JWT_SECRET` (32+ random characters), `DB_PASSWORD`, `CLIENT_ORIGIN` (the exact public
   `https://` address), `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters).
3. `docker compose up -d --build`
4. Put **HTTPS in front of the `web` container** (a load balancer, Caddy, or nginx with Let's Encrypt) forwarding to `WEB_PORT`, and
   pass `X-Forwarded-Proto`. The stack does not terminate TLS itself. Do not run it on the open internet over plain HTTP.
5. Sign in as the admin, then **delete `ADMIN_PASSWORD` from `.env`** and run `docker compose up -d` again.
6. Create doctors, departments and staff from the admin dashboard. No demo accounts exist in production.

The server refuses to start (and says why) if `JWT_SECRET`, `CLIENT_ORIGIN` or `DATABASE_URL` is missing or weak, or if the payment
provider is still the mock one. Only a mock provider exists, so for a real launch you must add a real provider first.
`ALLOW_MOCK_PAYMENTS=1` is for staging and demo sites only.

## Updating

```
git pull
docker compose up -d --build
```

The database schema updates itself on start (additive changes only). Take a backup first.

## Backups (do this before you need it)

```
scripts/backup.sh                       # writes backups/<timestamp>/db.dump and files.tar
scripts/restore.sh backups/<timestamp>  # replaces current data; asks you to type "restore"
```

Backups contain patient data. Encrypt them and copy them off the server on a schedule (cron), then **practise a restore** on a
spare machine. An untested backup is not a backup. Encrypt the server disk as well.

## Moving existing lab files out of the database

If you upgraded from a version that kept lab files in the database: `docker compose exec server npm run move-files`.

## Settings reference

| Variable | Purpose |
|---|---|
| `JWT_SECRET`, `DB_PASSWORD`, `CLIENT_ORIGIN` | required (see above) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | first start only |
| `ALLOW_MOCK_PAYMENTS` | `1` allows the mock payment provider (staging only) |
| `WEB_PORT` | host port for the web container |
| `JITSI_DOMAIN` | video server (default `meet.jit.si`). If you change it, also change it in `client/security-headers.conf` |
| `DB_SSL`, `DB_POOL_MAX` | for an external managed Postgres: remove the `db` service and set `DATABASE_URL` yourself (Supabase: see SUPABASE.md) |
| `REQUEST_LOG`, `NOTIFY_LOG` | JSON request logs (on in compose); `NOTIFY_LOG=1` prints emails to the log: do not use in production |

## Not included

- TLS certificates and a domain; email/SMS and payment providers; monitoring and alerting; log shipping;
  more than one API instance (the rate limits are per instance); automatic deployment (CI only tests and builds).
