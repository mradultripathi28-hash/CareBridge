// Hosted-database settings (Supabase): SSL/CA handling and row level security on every table.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.DATABASE_URL
const { connectionConfig } = await import('../src/dbconn.js')
const { migrate, query, db } = await import('../src/db.js')
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const url = 'postgres://u:p%40ss@host.example:6543/postgres?sslmode=require&application_name=cb'
  assert.deepEqual(connectionConfig({ DATABASE_URL: url }), { connectionString: url, ssl: undefined })
  const on = connectionConfig({ DATABASE_URL: url, DB_SSL: '1' })
  assert.equal(on.ssl.rejectUnauthorized, true); assert.ok(!on.connectionString.includes('sslmode')); assert.ok(on.connectionString.includes('application_name=cb')); assert.ok(on.connectionString.includes('p%40ss'))
  const ca = connectionConfig({ DATABASE_URL: url, DB_SSL_CA: '-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----', DB_SSL_INSECURE: '1' })
  assert.equal(ca.ssl.rejectUnauthorized, true); assert.equal(ca.ssl.ca.split('\n').length, 3)          // a CA always means verify
  assert.equal(connectionConfig({ DATABASE_URL: url, DB_SSL: '1', DB_SSL_INSECURE: '1' }).ssl.rejectUnauthorized, false)
  t('SSL settings: CA certificate is verified, sslmode in the URL cannot override it')

  await migrate(); await migrate() // idempotent
  const open = await query(`SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND NOT rowsecurity`)
  assert.deepEqual(open, [])
  await query(`INSERT INTO departments (name) VALUES ('RLS check')`)
  assert.equal((await query('SELECT * FROM departments')).length, 1)                                       // the owner still works
  await db.exec(`CREATE ROLE outsider; GRANT USAGE ON SCHEMA public TO outsider; GRANT SELECT ON ALL TABLES IN SCHEMA public TO outsider; SET ROLE outsider`)
  assert.equal((await query('SELECT * FROM departments')).length, 0)                                       // like Supabase's anon role
  await db.exec('RESET ROLE')
  t('every table has row level security: the owner reads normally, another role sees nothing even with SELECT granted')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { process.exit(process.exitCode ?? 0) }
