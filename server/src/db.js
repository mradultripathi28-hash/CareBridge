// Database layer. Two interchangeable backends exposing the same `query`, `one`, `tx` and `db.exec`:
//  - DATABASE_URL set  -> hosted PostgreSQL through a `pg` Pool (use this in production)
//  - otherwise         -> PGlite, an embedded PostgreSQL for development and tests
import { mkdirSync } from 'node:fs'
import { connectionConfig } from './dbconn.js'

const url = process.env.DATABASE_URL
let backend

if (url) {
  const pg = (await import('pg')).default
  pg.types.setTypeParser(20, Number)      // int8 (count(*), bigint) as number, like PGlite
  pg.types.setTypeParser(1700, Number)    // numeric (sum, avg)
  const pool = new pg.Pool({
    ...connectionConfig(),
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  })
  pool.on('error', (e) => console.error('idle database client error:', e.message))
  backend = {
    kind: 'pg',
    exec: (sql) => pool.query(sql),
    // Schema setup under a cluster-wide lock: on serverless several instances can start at once. The lock is tied to
    // the transaction, so it also works through a transaction-mode pooler (Supabase port 6543, PgBouncer).
    async execExclusive(sql) {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        await c.query('SELECT pg_advisory_xact_lock(727274)')
        await c.query(sql)
        await c.query('COMMIT')
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {})
        throw e
      } finally { c.release() }
    },
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async tx(fn) {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        const out = await fn(async (sql, params = []) => (await c.query(sql, params)).rows)
        await c.query('COMMIT')
        return out
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {})
        throw e
      } finally { c.release() }
    },
    close: () => pool.end(),
  }
} else {
  const { PGlite } = await import('@electric-sql/pglite')
  const dir = process.env.DB_DIR ?? './data/pg'
  if (dir !== 'memory') mkdirSync(dir, { recursive: true })
  const lite = new PGlite(dir === 'memory' ? undefined : dir)
  backend = {
    kind: 'pglite',
    exec: (sql) => lite.exec(sql),
    execExclusive: (sql) => lite.exec(sql),
    query: async (sql, params = []) => (await lite.query(sql, params)).rows,
    tx: (fn) => lite.transaction((t) => fn((sql, params = []) => t.query(sql, params).then((r) => r.rows))),
    close: () => lite.close(),
  }
}

export const db = backend
export const query = (sql, params = []) => backend.query(sql, params)
export const one = async (sql, params = []) => (await query(sql, params))[0] ?? null
export const tx = (fn) => backend.tx(fn)

export async function migrate() {
  await db.execExclusive(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('patient','doctor','admin')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS departments (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS doctors (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      department_id INT NOT NULL REFERENCES departments(id),
      speciality TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      fee INT NOT NULL DEFAULT 0,
      experience_years INT NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS availability (
      id SERIAL PRIMARY KEY,
      doctor_id INT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      weekday INT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      slot_minutes INT NOT NULL DEFAULT 30,
      UNIQUE (doctor_id, weekday)
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id SERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      patient_id INT NOT NULL REFERENCES users(id),
      doctor_id INT NOT NULL REFERENCES doctors(id),
      date DATE NOT NULL,
      start_time TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','confirmed','checked-in','completed','cancelled')),
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- Server-side double-booking prevention: one live appointment per doctor slot.
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_live_slot
      ON appointments (doctor_id, date, start_time) WHERE status <> 'cancelled';

    -- ===== Phase 2 =====
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reminder_sent BOOLEAN NOT NULL DEFAULT false;

    CREATE TABLE IF NOT EXISTS consultations (
      id SERIAL PRIMARY KEY,
      appointment_id INT NOT NULL UNIQUE REFERENCES appointments(id),
      doctor_id INT NOT NULL REFERENCES doctors(id),
      patient_id INT NOT NULL REFERENCES users(id),
      symptoms TEXT NOT NULL DEFAULT '',
      diagnosis TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      treatment_plan TEXT NOT NULL DEFAULT '',
      follow_up_date DATE,
      finalized_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS prescription_items (
      id SERIAL PRIMARY KEY,
      consultation_id INT NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
      medicine TEXT NOT NULL,
      dosage TEXT NOT NULL DEFAULT '',
      frequency TEXT NOT NULL DEFAULT '',
      duration TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS lab_requests (
      id SERIAL PRIMARY KEY,
      appointment_id INT NOT NULL REFERENCES appointments(id),
      doctor_id INT NOT NULL REFERENCES doctors(id),
      patient_id INT NOT NULL REFERENCES users(id),
      test_name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','completed')),
      result_text TEXT,
      file_name TEXT,
      file_type TEXT,
      file_data TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS invoices (
      id SERIAL PRIMARY KEY,
      number TEXT NOT NULL UNIQUE,
      appointment_id INT NOT NULL UNIQUE REFERENCES appointments(id),
      patient_id INT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid','void')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      paid_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS invoice_items (
      id SERIAL PRIMARY KEY,
      invoice_id INT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      amount INT NOT NULL CHECK (amount >= 0)
    );
    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      invoice_id INT NOT NULL REFERENCES invoices(id),
      amount INT NOT NULL,
      method TEXT NOT NULL,
      txn_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- At most one successful payment per invoice (guards against double payment).
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_invoice_payment ON payments (invoice_id);

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      read BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS notif_user ON notifications (user_id, read, created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_log (
      id SERIAL PRIMARY KEY,
      user_id INT REFERENCES users(id),
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- ===== Phase 3 =====
    -- Video consultations
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS video_enabled BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS consult_mode TEXT NOT NULL DEFAULT 'in-person'
      CHECK (consult_mode IN ('in-person','video'));
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS video_room TEXT;

    -- ABHA (recorded and format-checked only; not verified with ABDM)
    ALTER TABLE users ADD COLUMN IF NOT EXISTS abha_number TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS abha_address TEXT;

    -- Pharmacy & inventory
    CREATE TABLE IF NOT EXISTS medicines (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      unit TEXT NOT NULL DEFAULT 'tablet',
      price INT NOT NULL DEFAULT 0 CHECK (price >= 0),
      stock INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
      reorder_level INT NOT NULL DEFAULT 10 CHECK (reorder_level >= 0),
      active BOOLEAN NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS stock_movements (
      id SERIAL PRIMARY KEY,
      medicine_id INT NOT NULL REFERENCES medicines(id),
      delta INT NOT NULL,
      reason TEXT NOT NULL,
      user_id INT REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- A pharmacy sale gets its own invoice; consultation invoices stay separate.
    ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_appointment_id_key;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('patient','doctor','admin','lab','pharmacist','receptionist'));
    -- Front desk: arrival time, waiting-room token (per doctor per day) and when the patient was called in.
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS token_no INT;
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
    ALTER TABLE appointments ADD COLUMN IF NOT EXISTS called_at TIMESTAMPTZ;
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_queue_token ON appointments (doctor_id, date, token_no) WHERE token_no IS NOT NULL;
    ALTER TABLE lab_requests ADD COLUMN IF NOT EXISTS file_key TEXT;
    CREATE INDEX IF NOT EXISTS audit_created ON audit_log (created_at DESC);
    CREATE TABLE IF NOT EXISTS password_resets (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS request_id TEXT;
    ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS ip TEXT;
    -- Tamper-evident chain (see src/auditchain.js). Older rows keep NULLs and are reported as "unchained".
    ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS seq BIGINT;
    ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash TEXT;
    ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS hash TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS audit_seq ON audit_log (seq) WHERE seq IS NOT NULL;
    CREATE INDEX IF NOT EXISTS audit_request ON audit_log (request_id) WHERE request_id IS NOT NULL;
    -- Append-only history of what each user agreed to (the newest row per purpose is the current choice).
    CREATE TABLE IF NOT EXISTS consents (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL,
      version TEXT NOT NULL,
      granted BOOLEAN NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS consents_user ON consents (user_id, purpose, id DESC);
    -- Patient requests the clinic must act on: correct my data, close my account.
    CREATE TABLE IF NOT EXISTS account_requests (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('correction','closure')),
      detail TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','declined')),
      admin_note TEXT NOT NULL DEFAULT '',
      handled_by INT REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      handled_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_request ON account_requests (user_id, kind) WHERE status = 'open';
    -- Days a doctor is away (leave, conference). No slots are offered on these dates.
    CREATE TABLE IF NOT EXISTS doctor_time_off (
      id SERIAL PRIMARY KEY,
      doctor_id INT NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
      from_date DATE NOT NULL,
      to_date DATE NOT NULL CHECK (to_date >= from_date),
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS doctor_time_off_idx ON doctor_time_off (doctor_id, from_date, to_date);
    -- Doctor self sign-up. A listing stays hidden and unbookable (active=false) until an administrator approves it.
    -- Doctors that already existed, or are added by an administrator, count as approved.
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS approval TEXT NOT NULL DEFAULT 'approved' CHECK (approval IN ('pending','approved','rejected'));
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS qualification TEXT NOT NULL DEFAULT '';
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS registration_number TEXT NOT NULL DEFAULT '';
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS registration_council TEXT NOT NULL DEFAULT '';
    ALTER TABLE doctors ADD COLUMN IF NOT EXISTS review_note TEXT NOT NULL DEFAULT '';
    -- Earlier versions of a lab result that was corrected after publication (kept, never overwritten).
    CREATE TABLE IF NOT EXISTS lab_result_history (
      id SERIAL PRIMARY KEY,
      lab_request_id INT NOT NULL REFERENCES lab_requests(id),
      result_text TEXT,
      file_name TEXT,
      file_type TEXT,
      file_data TEXT,
      file_key TEXT,
      reason TEXT NOT NULL,
      amended_by INT REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS lab_history_req ON lab_result_history (lab_request_id);
    -- A prescription the pharmacy will not fill (patient buys elsewhere, medicine unavailable...). Hidden from the queue, never deleted.
    CREATE TABLE IF NOT EXISTS prescription_dismissals (
      id SERIAL PRIMARY KEY,
      consultation_id INT NOT NULL UNIQUE REFERENCES consultations(id),
      reason TEXT NOT NULL,
      user_id INT REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- Patient demographics and health summary; vitals taken during a consultation.
    CREATE TABLE IF NOT EXISTS patient_profiles (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      dob DATE, gender TEXT, blood_group TEXT,
      address TEXT NOT NULL DEFAULT '',
      emergency_name TEXT NOT NULL DEFAULT '', emergency_phone TEXT NOT NULL DEFAULT '',
      allergies TEXT NOT NULL DEFAULT '', conditions TEXT NOT NULL DEFAULT '',
      updated_by INT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS consultation_vitals (
      consultation_id INT PRIMARY KEY REFERENCES consultations(id) ON DELETE CASCADE,
      bp_sys INT, bp_dia INT, pulse INT, spo2 INT,
      temp_c NUMERIC(4,1), weight_kg NUMERIC(5,1), height_cm NUMERIC(5,1)
    );
    -- Two-step sign-in (authenticator app). The secret is stored encrypted; recovery codes only as hashes.
    CREATE TABLE IF NOT EXISTS user_mfa (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret_enc TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT false,
      last_step BIGINT NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      enabled_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      used_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS mfa_recovery_user ON mfa_recovery_codes (user_id, code_hash);
    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email_enabled BOOLEAN NOT NULL DEFAULT true,
      sms_enabled BOOLEAN NOT NULL DEFAULT false,
      sms_consent_at TIMESTAMPTZ,
      email_suppressed TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS message_outbox (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK (channel IN ('email','sms')),
      category TEXT NOT NULL,
      template TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','sent','delivered','bounced','complained','failed','skipped')),
      skip_reason TEXT,
      provider TEXT,
      provider_message_id TEXT,
      attempts INT NOT NULL DEFAULT 0,
      last_error TEXT,
      payload JSONB,
      dedupe_key TEXT UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      sent_at TIMESTAMPTZ,
      delivered_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS message_outbox_provider_id ON message_outbox (provider_message_id) WHERE provider_message_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS message_outbox_status ON message_outbox (status, id DESC);
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id);
    CREATE TABLE IF NOT EXISTS payment_attempts (
      id SERIAL PRIMARY KEY,
      invoice_id INT NOT NULL REFERENCES invoices(id),
      patient_id INT NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL,
      provider_order_id TEXT NOT NULL UNIQUE,
      provider_payment_id TEXT,
      amount INT NOT NULL CHECK (amount > 0),
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','paid','failed','cancelled','expired','duplicate')),
      idempotency_key TEXT,
      failure_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_attempt ON payment_attempts (invoice_id) WHERE status IN ('created','pending');
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_attempt_idem ON payment_attempts (patient_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id SERIAL PRIMARY KEY,
      event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      order_id TEXT,
      payment_id TEXT,
      outcome TEXT,
      received_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE invoices ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'consultation';
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_invoice_kind ON invoices (appointment_id, kind);
    CREATE TABLE IF NOT EXISTS dispensations (
      id SERIAL PRIMARY KEY,
      consultation_id INT NOT NULL UNIQUE REFERENCES consultations(id),
      dispensed_by INT REFERENCES users(id),
      invoice_id INT REFERENCES invoices(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS dispensation_items (
      id SERIAL PRIMARY KEY,
      dispensation_id INT NOT NULL REFERENCES dispensations(id) ON DELETE CASCADE,
      medicine_id INT NOT NULL REFERENCES medicines(id),
      quantity INT NOT NULL CHECK (quantity > 0),
      unit_price INT NOT NULL
    );

    -- Insurance
    CREATE TABLE IF NOT EXISTS insurance_policies (
      id SERIAL PRIMARY KEY,
      user_id INT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      policy_number TEXT NOT NULL,
      member_id TEXT NOT NULL DEFAULT '',
      valid_until DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS insurance_claims (
      id SERIAL PRIMARY KEY,
      invoice_id INT NOT NULL REFERENCES invoices(id),
      policy_id INT NOT NULL REFERENCES insurance_policies(id),
      claimed_amount INT NOT NULL CHECK (claimed_amount > 0),
      approved_amount INT NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
      status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
      note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_claim ON insurance_claims (invoice_id) WHERE status IN ('submitted','approved');
    CREATE TABLE IF NOT EXISTS insurance_providers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      adapter TEXT NOT NULL DEFAULT 'manual',
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_provider_name ON insurance_providers (lower(name));
    ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS provider_id INT REFERENCES insurance_providers(id);
    ALTER TABLE insurance_claims ADD COLUMN IF NOT EXISTS settled_amount INT NOT NULL DEFAULT 0 CHECK (settled_amount >= 0);
    ALTER TABLE insurance_claims ADD COLUMN IF NOT EXISTS last_settled_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS claim_events (
      id SERIAL PRIMARY KEY,
      claim_id INT NOT NULL REFERENCES insurance_claims(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      actor_user_id INT REFERENCES users(id) ON DELETE SET NULL,
      amount INT,
      detail TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS claim_events_claim ON claim_events (claim_id, id);
    -- Claims that existed before the timeline get their history reconstructed once (idempotent).
    INSERT INTO claim_events (claim_id, event, amount, created_at)
      SELECT c.id, 'submitted', c.claimed_amount, c.created_at FROM insurance_claims c
      WHERE NOT EXISTS (SELECT 1 FROM claim_events e WHERE e.claim_id = c.id);
    INSERT INTO claim_events (claim_id, event, amount, detail, created_at)
      SELECT c.id, CASE WHEN c.status='approved' THEN CASE WHEN c.approved_amount < c.claimed_amount THEN 'partially_approved' ELSE 'approved' END ELSE 'rejected' END,
             c.approved_amount, c.note, c.decided_at
      FROM insurance_claims c
      WHERE c.status <> 'submitted' AND c.decided_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM claim_events e WHERE e.claim_id = c.id AND e.event IN ('approved','partially_approved','rejected'));
    CREATE TABLE IF NOT EXISTS claim_documents (
      id SERIAL PRIMARY KEY,
      claim_id INT NOT NULL REFERENCES insurance_claims(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      size INT NOT NULL,
      file_data TEXT,
      file_key TEXT,
      uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- Hosted platforms such as Supabase can publish tables of the public schema through their own web API.
    -- Row level security with no policies closes that door; the app connects as the table owner, which is not affected.
    -- Keep this block last so that it covers every table created above.
    DO $$
    DECLARE t record;
    BEGIN
      FOR t IN SELECT schemaname, tablename FROM pg_tables
               WHERE schemaname = current_schema() AND tableowner = current_user AND NOT rowsecurity
      LOOP
        EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
      END LOOP;
    END $$;
  `)
}
