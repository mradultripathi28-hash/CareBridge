// One-off: moves lab files still stored inside the database into the configured storage driver.
// Usage: STORAGE_DRIVER=disk STORAGE_DIR=/var/lib/carebridge/files node src/move-files.js
// Safe to re-run; each file is written, then its database copy is cleared, one row at a time.
import { migrate, query, db } from './db.js'
import { storage } from './storage.js'

const store = storage()
if (!store) { console.error('Set STORAGE_DRIVER=disk (or another driver) first.'); process.exit(1) }
await migrate()
const rows = await query('SELECT id, file_data FROM lab_requests WHERE file_data IS NOT NULL AND file_key IS NULL')
for (const r of rows) {
  const key = await store.put(Buffer.from(r.file_data, 'base64'))
  await query('UPDATE lab_requests SET file_key=$1, file_data=NULL WHERE id=$2 AND file_data IS NOT NULL', [key, r.id])
}
console.log(`Moved ${rows.length} file(s).`)
await db.close()
