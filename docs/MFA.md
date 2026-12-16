# Two-step sign-in (authenticator app)

Optional for every role; can be **required** per role. After the password, the person enters a 6-digit code from an authenticator app (Google/Microsoft Authenticator, Authy, 1Password, ...).

## How it works
- **TOTP** (RFC 6238: SHA-1, 6 digits, 30 s), implemented in `server/src/mfa.js` with no extra dependency and checked against the RFC 6238 / 4226 test vectors in `mfa.test.js`. A code is accepted for the current 30-second window and one either side (clock drift), and **each window can be used only once**, so an intercepted code cannot be replayed.
- **Sign-in:** `POST /api/auth/login` returns `{ mfaRequired, mfaToken }` (a 5-minute token that opens nothing else) instead of a session. `POST /api/auth/mfa/login` with the token and a code (or a recovery code) returns the real session. Wrong codes count toward the same lockout as wrong passwords (5 tries, 15 minutes).
- **Enrolment:** Account tab -> Two-step sign-in. Re-checks the password, shows a setup key (type it into the app) and the `otpauth://` link, and turns on only after a valid code is confirmed. Then shows **10 single-use recovery codes, once** (stored only as hashes).
- **Storage:** the secret is encrypted with AES-256-GCM using `MFA_ENCRYPTION_KEY` (or a key derived from `JWT_SECRET` if unset). Tables: `user_mfa`, `mfa_recovery_codes`.
- **Turning off / new recovery codes:** need the password **and** a valid code.
- **Lost phone and recovery codes:** an admin uses Staff -> *Reset two-step* (`POST /api/admin/users/:id/mfa-reset`). It is audited and the person is notified. Admins cannot reset themselves.

## Requiring it
```
MFA_REQUIRED_ROLES=admin,doctor     # any of: patient, doctor, admin, lab, pharmacist
```
People in those roles can sign in, but every API call except the sign-in/setup endpoints returns `403 mfa_setup_required` until they enrol; the app sends them to `/security`. They cannot turn it off. Recommended for **admin** (and doctors) before any real use. It is not on by default so the demo logins keep working.

## Limits
- No QR code (setup is by typing the key or the link on the phone) to avoid a dependency; add a QR library if you want scanning.
- No SMS or e-mail codes (they are weaker, and need provider keys). No hardware keys / passkeys.
- Resetting a person's two-step relies on the admin account being sound, which is why admin should itself require it.
- Not independently security-reviewed.
