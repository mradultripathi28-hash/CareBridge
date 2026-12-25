# Running the database on Supabase

The app uses plain PostgreSQL through `DATABASE_URL`, so moving from Neon is a settings change. It creates and upgrades its own tables at start. Only the database moves: sign-in stays the app's own (not Supabase Auth) and lab files stay where they are.

## 1. Create the project
1. Create a project at supabase.com. Pick a region close to your users and note the database password.
2. **Project Settings -> Data API: turn it off.** The app does not use it. (The app also enables row level security on all its tables, as a second layer. Never add policies for `anon` or `authenticated`.)
3. **Project Settings -> Database -> SSL configuration:** download the CA certificate. Turning on "Enforce SSL" is recommended.

## 2. Settings for the server
Copy a connection string from the **Connect** button:

| Where the server runs | Use | Port |
|---|---|---|
| Vercel / serverless | Transaction pooler | 6543 |
| A VM or container that stays running | Session pooler | 5432 |

The "Direct connection" string needs IPv6 (or the paid IPv4 add-on), so prefer a pooler.

```
DATABASE_URL=postgres://postgres.<project-ref>:<password>@<pooler-host>:6543/postgres
DB_SSL=1
DB_SSL_CA=<path to the certificate file, or the certificate text itself>
DB_POOL_MAX=3        # serverless; 10 is fine for a single long-running server
```
Percent-encode special characters in the password (`@` is `%40`). On Vercel, paste the certificate text as the value of `DB_SSL_CA`. Do not use `DB_SSL_INSECURE=1`: it stops checking who you are connected to.

Put these in your host's environment settings (or an untracked `.env`). Never commit them.

The bundled `docker-compose.yml` runs its own PostgreSQL; to use Supabase with it, remove the `db` service and pass these variables to the server.

## 3. Copy existing data (only if Neon holds data you want)
With no data to keep, skip this: start the server and it builds an empty schema (set `ADMIN_EMAIL` / `ADMIN_PASSWORD` for the first administrator).

Otherwise, with the PostgreSQL client tools (same major version as Neon or newer), with the Data API already off, and the app stopped so nothing changes during the copy:
```
pg_dump "<neon direct url>" --schema=public --no-owner --no-privileges -Fc -f carebridge.dump
pg_restore --no-owner --no-privileges -d "<supabase session pooler url>" carebridge.dump
```
`schema "public" already exists` can be ignored; read any other error. Then:
1. Start the server once (this applies row level security).
2. Sign in, check patients and appointments, and run **Audit log -> verify integrity**.
3. Delete `carebridge.dump`: it contains personal data.

Keep the Neon database until you have used Supabase for a while. Removing it is your decision.

## 4. Check
- `GET /health` returns `{"ok":true}`.
- In Supabase **Table Editor** every table shows row level security enabled.
- Backups: check what your Supabase plan includes. The free plan has no automatic backups you can rely on and pauses inactive projects, so it is not suitable for real patient data.
