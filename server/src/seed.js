import bcrypt from 'bcryptjs'
import { db, migrate, query, one } from './db.js'

// Demo data. Demo credentials are documented in the README.
// Phase 3 demo data; runs once on any database (new or upgraded from an earlier phase).
async function seedPhase3() {
  if (await one('SELECT id FROM medicines LIMIT 1')) return
  for (const [name, unit, price, stock, reorder] of [
    ['Paracetamol 500mg', 'tablet', 2, 200, 50], ['Amoxicillin 500mg', 'capsule', 12, 80, 30],
    ['Amlodipine 5mg', 'tablet', 5, 120, 40], ['Aspirin 75mg', 'tablet', 1, 150, 50],
    ['Cetirizine 10mg', 'tablet', 3, 12, 25], ['ORS sachet', 'sachet', 15, 60, 20],
  ]) await query('INSERT INTO medicines (name,unit,price,stock,reorder_level) VALUES ($1,$2,$3,$4,$5)', [name, unit, price, stock, reorder])
  await query(`UPDATE doctors SET video_enabled = true WHERE user_id IN (SELECT id FROM users WHERE email IN ('doctor@carebridge.test','imran@carebridge.test'))`)
}

// Demo lab technician and pharmacist (idempotent; also added to databases seeded earlier).
async function seedStaff() {
  const hash = await bcrypt.hash('Demo@1234', 10)
  for (const [name, email, role] of [['Lab Technician', 'lab@carebridge.test', 'lab'], ['Pharmacist', 'pharmacy@carebridge.test', 'pharmacist'], ['Receptionist', 'reception@carebridge.test', 'receptionist']])
    await query(`INSERT INTO users (name,email,password_hash,role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING`, [name, email, hash, role])
}

export async function seed({ reset = false } = {}) {
  await migrate()
  if (reset) await db.exec('TRUNCATE appointments, availability, doctors, departments, users, medicines RESTART IDENTITY CASCADE')
  if (await one('SELECT id FROM users LIMIT 1')) { await seedPhase3(); await seedStaff(); return false }

  const hash = await bcrypt.hash('Demo@1234', 10)
  const mkUser = async (name, email, role, phone) =>
    (await query(`INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [name, email, phone, hash, role]))[0].id

  await mkUser('Hospital Admin', 'admin@carebridge.test', 'admin', '9000000000')
  await mkUser('Demo Patient', 'patient@carebridge.test', 'patient', '9000000001')
  await seedStaff()

  const deps = {}
  for (const [n, d] of [
    ['Cardiology', 'Heart and vascular care'], ['Pediatrics', 'Care for infants and children'],
    ['Orthopedics', 'Bones, joints and muscles'], ['General Medicine', 'Primary and preventive care'], ['Dermatology', 'Skin, hair and nails'],
  ]) deps[n] = (await query(`INSERT INTO departments (name,description) VALUES ($1,$2) RETURNING id`, [n, d]))[0].id

  const docs = [
    ['Dr. Asha Verma', 'doctor@carebridge.test', 'Cardiology', 'Interventional Cardiologist', 900, 14, 'Focus on preventive cardiology and heart failure management.'],
    ['Dr. Rohan Mehta', 'rohan@carebridge.test', 'Pediatrics', 'Pediatrician', 600, 9, 'Child wellness, vaccination and growth monitoring.'],
    ['Dr. Priya Nair', 'priya@carebridge.test', 'Orthopedics', 'Orthopedic Surgeon', 800, 11, 'Sports injuries and joint replacement.'],
    ['Dr. Imran Qureshi', 'imran@carebridge.test', 'General Medicine', 'General Physician', 400, 7, 'Everyday illness, diabetes and blood-pressure care.'],
    ['Dr. Neha Kapoor', 'neha@carebridge.test', 'Dermatology', 'Dermatologist', 700, 8, 'Acne, eczema and cosmetic dermatology.'],
  ]
  for (const [name, email, dep, spec, fee, exp, bio] of docs) {
    const uid = await mkUser(name, email, 'doctor', null)
    const [d] = await query(
      `INSERT INTO doctors (user_id,department_id,speciality,bio,fee,experience_years) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [uid, deps[dep], spec, bio, fee, exp])
    for (const wd of [1, 2, 3, 4, 5, 6])
      await query(`INSERT INTO availability (doctor_id,weekday,start_time,end_time,slot_minutes) VALUES ($1,$2,$3,$4,30)`,
        [d.id, wd, '09:00', wd === 6 ? '12:00' : '17:00'])
  }
  await seedPhase3()
  return true
}

if (process.argv[1]?.endsWith('seed.js')) {
  const did = await seed({ reset: process.argv.includes('--reset') })
  console.log(did ? 'Seeded demo data.' : 'Database already has data; use --reset to reseed.')
  process.exit(0)
}

// Production bootstrap: create the first admin from ADMIN_EMAIL / ADMIN_PASSWORD if no admin exists.
export async function bootstrapAdmin(env = process.env) {
  await migrate()
  if (await one(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)) return false
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: pw } = env
  if (!email || !pw || pw.length < 12) throw new Error('No admin exists: set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters) for the first start')
  const hash = await bcrypt.hash(pw, 10)
  await query(`INSERT INTO users (name,email,password_hash,role) VALUES ('Administrator',$1,$2,'admin')`, [email.toLowerCase(), hash])
  return true
}
