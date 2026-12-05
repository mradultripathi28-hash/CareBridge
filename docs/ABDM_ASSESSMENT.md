# ABDM integration assessment (Phase 3)

**Status:** assessment only. No ABDM integration is implemented. The platform stores a patient's ABHA number and address
as format-checked text, nothing more.

> **Caveat.** This is written from general knowledge of the Ayushman Bharat Digital Mission, not from the current
> specifications. ABDM APIs, milestones, certification steps and eligibility change. Before committing to scope or a
> timeline, read the current material at <https://abdm.gov.in> and the ABDM sandbox documentation, and have a qualified
> compliance professional review the legal obligations. This is not legal advice.

## 1. What participating in ABDM means

ABDM is a national network of registries, consent management and standard health-record exchange. A hospital or clinic
software product typically takes one or more of these roles:

| Role / capability | What it does | Relevance to CareBridge |
|---|---|---|
| **ABHA creation & verification** (often called milestone 1) | Create or verify a patient's 14-digit ABHA number and address, with the patient's consent/OTP | Patients could link their ABHA at registration instead of typing it |
| **Health Information Provider, HIP** (milestone 2) | Make a patient's records (prescriptions, diagnostic reports, visit summaries) available to the network **only with the patient's consent**, in the standard FHIR-based format | Our consultations, prescriptions and lab reports are the natural source data |
| **Health Information User, HIU** (milestone 3) | Request and view a patient's records held elsewhere, with consent | Doctors could see outside history; larger scope and privacy burden |
| **Facility and professional registries** | Register the clinic (facility registry) and doctors (professional registry) and use those IDs | Needed before going live as a HIP/HIU |
| **Consent manager** | Patient grants, reviews and revokes consent for each data share | Required for any record sharing; the app must honour revocation and expiry |

## 2. Where CareBridge stands today

| Area | Current state | Gap for ABDM |
|---|---|---|
| Patient identity | Email login; optional ABHA number/address stored, **unverified** | ABHA verification flow with OTP/consent; link and de-link handling |
| Clinical data | Structured consultations, prescription items, lab results (text + PDF/image) | Map to the standard FHIR bundles; stable coded identifiers (e.g. medicines, tests) instead of free text |
| Consent | Access rules and audit logging exist; no patient-controlled consent artefacts | Consent requests, purposes, validity periods, revocation, consent audit trail |
| Facility / doctors | No registry identifiers | Registry IDs for the clinic and each doctor |
| Security | Role-based access, hashed passwords, audit log of record access | Transport and signing requirements of the network, key management, incident response, stricter audit retention |
| Hosting / data | Embedded dev database | Production hosting with encryption at rest, backups, data-location decisions |
| Legal | None encoded | India's Digital Personal Data Protection Act 2023, medical-records retention rules, ABDM policies |

## 3. Recommended path

1. **Decide whether it is worth it.** ABDM participation is optional unless the client has a reason (government schemes,
   patient demand for ABHA, hospital policy). Ask the client; see the questions below.
2. **Register for the ABDM sandbox** and build against it first. Do not touch production credentials until the
   sandbox flows pass.
3. **Smallest valuable step first:** ABHA creation/verification and linking (patient convenience, low risk).
4. **Then HIP:** share finalized consultations, prescriptions and lab reports with consent.
   - Data modelling work: coded medicines and tests, FHIR resource mapping, versioning of finalized records.
   - Build a consent screen where patients can see what was shared, with whom, and revoke.
5. **HIU only if clinically needed**, since it expands both the privacy surface and the testing/certification effort.
6. Plan for the **certification/testing process** and the time it takes; do not promise a launch date before the sandbox
   work is scoped.

## 4. Open questions for the client

- Is ABDM participation a requirement, a differentiator, or not needed at all?
- Will the clinic share records (HIP), fetch records (HIU), or only support ABHA linking?
- Who is the legal owner of patient data, and who is the data-protection contact?
- Are there existing hospital systems that already integrate with ABDM and could act as the gateway?
- Retention and deletion expectations for medical records.

## 5. Risks

- **Scope creep:** each role (HIP, HIU) has its own functional and certification requirements.
- **Free-text clinical data** (medicine names, lab tests) will need cleanup before it maps cleanly to standard formats.
- **Consent errors are serious:** sharing without valid consent, or ignoring revocation, is a legal and trust failure.
- **Moving target:** specifications change; budget for rework.
