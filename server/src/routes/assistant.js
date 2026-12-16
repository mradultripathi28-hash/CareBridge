import { rateLimit } from '../security.js'
import { Router } from 'express'
import { query } from '../db.js'
import { HttpError, wrap } from '../util.js'

// Navigation assistant. Deliberately deterministic: it routes people to the right place and
// NEVER diagnoses, recommends medicines/doses, or replaces professional advice.
// Messages are not stored or logged. A hosted LLM could replace `answer()` later, but keep the
// emergency and no-medical-advice rules in front of it.
const r = Router()

// 30 messages a minute per IP (shared through Redis when REDIS_URL is set).
const limit = rateLimit({ name: 'assistant', windowMs: 60000, max: 30, message: 'Too many messages. Please wait a minute.' })

const has = (text, words) => words.some((w) => text.includes(w))

const EMERGENCY = ['chest pain', 'chest tightness', "can't breathe", 'cannot breathe', 'difficulty breathing', 'trouble breathing', 'short of breath',
  'unconscious', 'not breathing', 'severe bleeding', 'heavy bleeding', 'stroke', 'face drooping', 'seizure', 'heart attack', 'overdose', 'poison', 'choking']
const SELF_HARM = ['suicide', 'suicidal', 'kill myself', 'end my life', 'self harm', 'self-harm']
const ADVICE = ['should i take', 'what medicine', 'which medicine', 'what dose', 'dosage', 'how much should i take', 'diagnose', 'do i have', 'is it serious', 'prescribe me']

const SYMPTOMS = [
  ['Dermatology', ['rash', 'acne', 'itch', 'eczema', 'skin', 'hair fall', 'pimple', 'psoriasis']],
  ['Pediatrics', ['my child', 'my baby', 'infant', 'toddler', 'newborn', 'vaccination for', 'kid ']],
  ['Orthopedics', ['bone', 'joint', 'knee', 'back pain', 'fracture', 'sprain', 'shoulder pain', 'neck pain', 'ankle']],
  ['Cardiology', ['palpitation', 'blood pressure', 'high bp', 'heart', 'cholesterol']],
  ['General Medicine', ['fever', 'cold', 'cough', 'headache', 'stomach', 'vomit', 'diabetes', 'sugar', 'tired', 'fatigue', 'sore throat', 'body ache']],
]

const A = (label, to) => ({ label, to })
const TAB = (label, tab) => A(label, `/patient?tab=${tab}`)

async function answer(msg) {
  const t = ` ${msg.toLowerCase().replace(/\s+/g, ' ').trim()} `

  if (has(t, SELF_HARM)) return {
    emergency: true,
    reply: "I'm really sorry you're going through this. You deserve support right now. If you may act on these thoughts or are in danger, call 112 (India) or your local emergency number. In India you can also call Tele-MANAS at 14416 any time. Please reach out to someone you trust and stay with them.",
    actions: [],
  }
  if (has(t, EMERGENCY)) return {
    emergency: true,
    reply: 'This could be a medical emergency. Please call 112 (India) or your local emergency number now, or go to the nearest emergency department. Do not wait for an online appointment.',
    actions: [],
  }
  if (has(t, ADVICE)) return {
    reply: "I can't give medical advice, diagnose conditions or suggest medicines or doses. A doctor can do that safely. I can help you book an appointment.",
    actions: [A('Book an appointment', '/book'), A('Find a doctor', '/doctors')],
  }
  if (has(t, [' cancel', ' reschedule', 'change my appointment', 'move my appointment'])) return {
    reply: 'You can cancel or reschedule from your dashboard under Appointments (pending or confirmed visits only).', actions: [TAB('My appointments', 'appointments')] }
  if (has(t, ['prescription', 'medical record', 'my records', 'medical history', 'consultation notes'])) return {
    reply: 'Your finalized consultation notes and prescriptions are under Medical records in your dashboard, where you can print or save them as PDF.', actions: [TAB('Medical records', 'records')] }
  if (has(t, ['lab ', 'report', 'test result', 'blood test'])) return {
    reply: 'Lab requests and results (including downloadable reports) are under Lab reports in your dashboard.', actions: [TAB('Lab reports', 'labs')] }
  if (has(t, ['insurance', 'claim', 'policy', 'cashless'])) return {
    reply: 'Add your policy under Insurance in your dashboard, then submit a claim on an unpaid invoice from the Billing tab. The clinic reviews it and the covered amount is deducted from what you pay.', actions: [TAB('Insurance & profile', 'insurance'), TAB('Billing', 'billing')] }
  if (has(t, ['bill', 'pay ', 'payment', 'invoice', 'receipt', 'refund'])) return {
    reply: 'Invoices, online payment and receipts are under Billing in your dashboard.', actions: [TAB('Billing', 'billing'), TAB('Payment history', 'payments')] }
  if (has(t, ['abha', 'abdm', 'ayushman', 'health id'])) return {
    reply: 'You can save your ABHA number and address under Insurance & profile. They are stored for convenience only; linking and verification with the ABDM network is not enabled yet.', actions: [TAB('Insurance & profile', 'insurance')] }
  if (has(t, ['video', 'online consult', 'teleconsult', 'tele consult', 'remote consult'])) return {
    reply: 'Some doctors offer video consultations. Choose "Video" when booking; you can join from your dashboard starting 15 minutes before the appointment.', actions: [A('Book a video visit', '/book'), A('See doctors', '/doctors')] }
  if (has(t, ['privacy', 'my data', 'download my', 'export my', 'consent', 'data protection'])) return {
    reply: 'Under Insurance & profile you can download a copy of your data and manage what you have agreed to. The privacy notice explains what is kept and who can see it.', actions: [TAB('Privacy & my data', 'insurance'), A('Privacy notice', '/privacy')] }
  if (has(t, ['notification', 'reminder', 'sms', 'email me', 'e-mail me', 'unsubscribe'])) return {
    reply: 'You can turn e-mail on or off and opt in to SMS reminders under Insurance & profile. Security e-mails such as password resets are always sent.', actions: [TAB('Notification settings', 'insurance')] }
  if (has(t, ['log in', 'login', 'sign in', 'register', 'sign up', 'create account', 'forgot password', 'reset my password', 'reset password', 'password'])) return {
    reply: 'You can sign in, create a patient account, or reset a forgotten password here.', actions: [A('Sign in', '/login'), A('Register', '/register'), A('Reset password', '/forgot-password')] }

  for (const [dept, words] of SYMPTOMS) {
    if (has(t, words)) {
      const d = (await query('SELECT id FROM departments WHERE name = $1', [dept]))[0]
      return {
        reply: `I can't diagnose, but ${dept} is usually the right place for this. A doctor there can assess you properly. If it gets worse or you feel very unwell, seek urgent care or call 112.`,
        actions: [d ? A(`See ${dept} doctors`, `/doctors?department=${d.id}`) : A('Find a doctor', '/doctors'), A('Book an appointment', '/book')],
      }
    }
  }
  if (has(t, ['book', 'appointment', 'see a doctor', 'consult', 'visit'])) return {
    reply: 'You can book in a minute: pick a department and doctor, then choose a live time slot.', actions: [A('Book an appointment', '/book')] }
  if (has(t, ['doctor', 'department', 'speciali', 'timing', 'hours', 'fee'])) return {
    reply: 'Browse our doctors by department to see specialities, experience and consultation fees.', actions: [A('Our doctors', '/doctors')] }

  return {
    reply: 'I can help you book or manage appointments, find the right department, and locate your records, lab reports, bills and insurance. I can\'t give medical advice. What would you like to do?',
    actions: [A('Book an appointment', '/book'), A('Our doctors', '/doctors'), A('My dashboard', '/patient')],
  }
}

r.post('/', limit, wrap(async (req, res) => {
  const msg = req.body?.message
  if (typeof msg !== 'string' || !msg.trim() || msg.length > 500) throw new HttpError(400, 'Send a message of 1-500 characters')
  res.json(await answer(msg))
}))

export default r
