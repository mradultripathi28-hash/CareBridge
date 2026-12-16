# Audit log hash chain

**Status:** implemented and tested (6 checks). This makes tampering *detectable*. It does not make the log immutable, and it is not a legal-compliance claim; that needs independent review.

## How it works
Each new audit entry stores `seq`, `prev_hash` and `hash`, where `hash` = SHA-256 of the entry's fields (user, action, target, request id, IP, time) together with the previous entry's hash. Writers take a database lock so entries get one gap-free order, even under concurrent requests. Admin → Audit log → **Check log integrity** (`GET /api/admin/audit/verify`) walks the chain and reports edited entries and missing entries, with their sequence numbers. Each check is itself audited.

## What it detects
- An entry edited after it was written.
- An entry deleted from the middle, or entries re-ordered.

## What it does NOT detect
- Someone with full database write access who recomputes every later hash.
- Removal of the newest entries (the tail). **Mitigation:** copy the "latest entry" hash shown after a check to somewhere outside the database (a ticket, a signed e-mail, a separate store) on a schedule. A later check showing a lower sequence number, or a different hash for that number, proves tampering.
- Anything written before the migration: older rows are counted as "pre-date the chain" and are not covered.

## Retention
`AUDIT_RETENTION_DAYS` purges the *oldest* entries. The oldest remaining chained entry becomes the starting point, so a purge is not reported as tampering. Purges are audited.

## Operational notes
- Additive migration: `audit_log.seq`, `prev_hash`, `hash` (+ unique index on `seq`). No data is changed or deleted.
- Audit writes are now serialized by a lock; at this app's volume the cost is negligible. If audit writes ever become a bottleneck, batch or shard the chain.
- Stronger options for later: database roles that cannot UPDATE/DELETE `audit_log`, shipping entries to write-once storage, or a signed periodic checkpoint.
