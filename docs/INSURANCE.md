# Insurance: Phase 5 (intermediate scope)

**Status:** implemented and tested (6 server checks). Admin screens opened in a browser; the patient claim-details screen was tested through the API only.

## What exists
- **Insurer registry** (admin → Insurance claims → Insurers): add, deactivate. Patients pick an insurer from the active list or type a name ("other"); existing free-text policies keep working.
- **Adapter architecture** (`server/src/insurance/adapters.js`): each insurer names an adapter with `submit(claim)`. **Only `manual` exists**: clinic staff review claims inside CareBridge. There is no simulated insurer, and the API refuses to select an adapter that is not implemented. A real TPA/insurer adapter needs that insurer's API documentation, credentials and agreement; it is not built.
- **Claim timeline:** submitted, documents added, approved / partly approved / rejected (with the reason), insurer payments. Older claims got their history reconstructed once by the migration. Patients do not see internal settlement entries.
- **Claim documents:** PDF/PNG/JPEG, 1.5 MB, 5 per claim, only while the claim is under review; patient (owner) and admin only; downloads audited; stored like lab files (DB or disk driver). Admins are notified of new documents.
- **Partial approval:** already supported (approved amount ≤ claimed); now shown as "partly approved" and reduces what the patient pays. Existing rules unchanged: one active claim per invoice, decisions only on unpaid invoices, claims frozen while an online payment is open.
- **Settlement and reconciliation:** admin records insurer payments (amount + reference, in parts, never above the approved amount). The Reconciliation tab shows per insurer: claims, pending, approved, received, still due, and the oldest unpaid approvals.
- Patients are notified of decisions (in-app and, per their preferences, e-mail).

## Database (additive)
`insurance_providers`, `claim_events`, `claim_documents`; `insurance_policies.provider_id`; `insurance_claims.settled_amount`, `last_settled_at`.

## Not built
- Automatic claim submission or status polling with any insurer; cashless pre-authorization; e-mail/SMS to insurers.
- "More information needed" claim state; claim appeals; bulk reconciliation import from insurer statements.
- Document virus scanning.

## Consent (enforced)
Submitting a claim, and adding a document to a claim, require the patient's **current** "share claim details with my insurer" consent (`insurance_sharing`, see `DATA_PROTECTION.md`). Without it the API answers 403 with `code: consent_required`, and the Billing screen asks the patient to agree and then submits. Consent given for older wording does not count. Withdrawing consent blocks new claims and uploads; it does not recall data already submitted or delete existing claims. Clinic staff who review an existing claim are not blocked by a later withdrawal.
