// Connection settings for a hosted PostgreSQL (Supabase, Neon, RDS, self-hosted). Kept apart from db.js so it can be tested.
import { readFileSync } from 'node:fs'

// DB_SSL_CA: the provider's CA certificate, either the PEM text itself or a path to the file. With it the server
// certificate is verified, which is the right way to connect to Supabase.
export function connectionConfig(env = process.env) {
  const ca = env.DB_SSL_CA
    ? (env.DB_SSL_CA.includes('-----BEGIN') ? env.DB_SSL_CA.replace(/\\n/g, '\n') : readFileSync(env.DB_SSL_CA, 'utf8'))
    : undefined
  let connectionString = env.DATABASE_URL
  if (!ca && env.DB_SSL !== '1') return { connectionString, ssl: undefined }
  // `sslmode` and friends in the URL would silently replace the `ssl` object below, so take them out.
  const u = new URL(connectionString)
  for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) u.searchParams.delete(k)
  connectionString = u.toString()
  return { connectionString, ssl: { ...(ca ? { ca } : {}), rejectUnauthorized: ca ? true : env.DB_SSL_INSECURE !== '1' } }
}
