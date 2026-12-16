import { query, one } from './db.js'
import { HttpError } from './util.js'

// What patients can agree to. Changing the text of a purpose means bumping its version, which asks for consent again.
export const PURPOSES = {
  privacy_notice: { version: '1', required: true, label: 'I have read the privacy notice and agree to CareBridge processing my personal and health data to provide care, billing and appointment services.' },
  insurance_sharing: { version: '1', required: false, label: 'I agree to share my claim details and supporting documents with my insurer when I submit an insurance claim.' },
}

// Newest decision per purpose; purposes never answered show granted: false.
export async function currentConsents(userId) {
  const rows = await query('SELECT DISTINCT ON (purpose) purpose, version, granted, created_at FROM consents WHERE user_id=$1 ORDER BY purpose, id DESC', [userId])
  return Object.entries(PURPOSES).map(([purpose, def]) => {
    const row = rows.find((x) => x.purpose === purpose)
    return { purpose, label: def.label, required: def.required, currentVersion: def.version, version: row?.version ?? null, granted: Boolean(row?.granted), at: row?.created_at ?? null, outdated: Boolean(row?.granted && row.version !== def.version) }
  })
}

// Throws unless the user's newest answer for this purpose is "granted" for the current wording.
export async function requireConsent(userId, purpose, message) {
  const row = await one('SELECT version, granted FROM consents WHERE user_id=$1 AND purpose=$2 ORDER BY id DESC LIMIT 1', [userId, purpose])
  if (!row?.granted || row.version !== PURPOSES[purpose].version) throw new HttpError(403, message, 'consent_required')
}
