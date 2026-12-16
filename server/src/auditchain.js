import { createHash } from 'node:crypto'
import { query, tx } from './db.js'

// Tamper-evident audit log. Every new entry stores the SHA-256 of its own fields plus the previous entry's hash,
// so editing or removing an entry in the middle breaks the chain from that point on and verify() reports where.
// This is DETECTION, not prevention: someone with full database access can rewrite the whole chain, or cut off the
// newest entries. Record the "head" hash somewhere outside the database (see docs/AUDIT_CHAIN.md) to catch that.
const GENESIS = 'GENESIS'

export const hashEntry = (seq, prev, e) =>
  createHash('sha256').update(JSON.stringify([seq, prev, e.user_id ?? null, e.action, e.entity, e.entity_id ?? null, e.request_id ?? null, e.ip ?? null, new Date(e.created_at).toISOString()])).digest('hex')

// Appends one chained entry. A transaction-scoped advisory lock keeps concurrent writers in a single order.
export async function appendAudit(e) {
  const createdAt = new Date()
  await tx(async (q) => {
    await q('SELECT pg_advisory_xact_lock(727275)')
    const last = (await q('SELECT seq, hash FROM audit_log WHERE hash IS NOT NULL ORDER BY seq DESC LIMIT 1'))[0]
    const seq = last ? Number(last.seq) + 1 : 1
    const prev = last ? last.hash : GENESIS
    const hash = hashEntry(seq, prev, { ...e, created_at: createdAt })
    await q(`INSERT INTO audit_log (user_id,action,entity,entity_id,request_id,ip,created_at,seq,prev_hash,hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [e.user_id ?? null, e.action, e.entity, e.entity_id ?? null, e.request_id ?? null, e.ip ?? null, createdAt.toISOString(), seq, prev, hash])
  })
}

// Walks the chain in order. Entries older than the chain (written before it existed) are counted, not checked.
// The oldest remaining chained entry is the starting anchor, because retention may have purged what came before.
export async function verifyChain() {
  const problems = []
  let checked = 0, prevSeq = null, prevHash = null, first = null, head = null, after = 0
  for (;;) {
    const rows = await query(`SELECT id, seq, prev_hash, hash, user_id, action, entity, entity_id, request_id, ip, created_at FROM audit_log WHERE hash IS NOT NULL AND seq > $1 ORDER BY seq LIMIT 1000`, [after])
    if (!rows.length) break
    for (const r of rows) {
      const seq = Number(r.seq)
      if (first === null) first = seq
      else if (seq !== prevSeq + 1) problems.push({ seq, id: r.id, problem: `entries missing between #${prevSeq} and #${seq}` })
      else if (r.prev_hash !== prevHash) problems.push({ seq, id: r.id, problem: 'does not follow the previous entry' })
      if (hashEntry(seq, r.prev_hash, r) !== r.hash) problems.push({ seq, id: r.id, problem: 'contents do not match the recorded hash (edited)' })
      prevSeq = seq; prevHash = r.hash; head = { seq, hash: r.hash }; checked++; after = seq
    }
  }
  const unchained = Number((await query('SELECT count(*)::int AS n FROM audit_log WHERE hash IS NULL'))[0].n)
  return { ok: problems.length === 0, checked, unchained, firstSeq: first, head, problems: problems.slice(0, 50), problemCount: problems.length, checkedAt: new Date().toISOString() }
}
