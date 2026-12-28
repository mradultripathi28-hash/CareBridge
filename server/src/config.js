// Central, validated configuration. In production the server refuses to start with unsafe settings.
export const isProd = process.env.NODE_ENV === 'production'
const DEV_SECRET = 'dev-only-secret-change-me'

export const JWT_SECRET = process.env.JWT_SECRET ?? DEV_SECRET

export function validateConfig(env = process.env) {
  const problems = []
  if (env.REDIS_URL && !/^rediss?:\/\//.test(env.REDIS_URL)) problems.push('REDIS_URL must start with redis:// or rediss://')
  if (env.CRON_SECRET && env.CRON_SECRET.length < 24) problems.push('CRON_SECRET must be at least 24 characters')
  if (env.AUDIT_RETENTION_DAYS && !(Number(env.AUDIT_RETENTION_DAYS) >= 90)) problems.push('AUDIT_RETENTION_DAYS must be 90 or more (or unset to keep the audit log)')
  if (env.AUDIT_IP && !['full', 'truncate', 'off', '0'].includes(env.AUDIT_IP.toLowerCase())) problems.push('AUDIT_IP must be full, truncate or off')
  if (env.MFA_REQUIRED_ROLES && env.MFA_REQUIRED_ROLES.split(',').some((r) => !['patient', 'doctor', 'admin', 'lab', 'pharmacist', 'receptionist'].includes(r.trim()))) problems.push('MFA_REQUIRED_ROLES must be a comma-separated list of: patient, doctor, admin, lab, pharmacist, receptionist')
  if (env.MFA_ENCRYPTION_KEY && env.MFA_ENCRYPTION_KEY.length < 32) problems.push('MFA_ENCRYPTION_KEY must be at least 32 characters')
  if (env.EMAIL_PROVIDER === 'resend')
    for (const k of ['RESEND_API_KEY', 'EMAIL_FROM']) if (!env[k]) problems.push(`${k} must be set when EMAIL_PROVIDER=resend`)
  if (env.SMS_PROVIDER === 'msg91' && !env.MSG91_AUTH_KEY) problems.push('MSG91_AUTH_KEY must be set when SMS_PROVIDER=msg91')
  if (env.PAYMENT_PROVIDER === 'razorpay')
    for (const k of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'])
      if (!env[k]) problems.push(`${k} must be set when PAYMENT_PROVIDER=razorpay`)
  if (env.NODE_ENV !== 'production') return problems
  if (!env.JWT_SECRET || env.JWT_SECRET === DEV_SECRET || env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be set to a random string of at least 32 characters')
  if (!env.CLIENT_ORIGIN) problems.push('CLIENT_ORIGIN must be set to the exact site origin, e.g. https://clinic.example.com')
  if (!env.DATABASE_URL) problems.push('DATABASE_URL must point to a hosted PostgreSQL database (the embedded database is for development only)')
  if ((env.PAYMENT_PROVIDER ?? 'mock') === 'mock') problems.push('PAYMENT_PROVIDER is "mock": no real money will move. Set ALLOW_MOCK_PAYMENTS=1 to run a staging site anyway')
  return problems.filter((p) => !(p.startsWith('PAYMENT_PROVIDER') && env.ALLOW_MOCK_PAYMENTS === '1'))
}

export function assertConfig() {
  const problems = validateConfig()
  if (problems.length) {
    console.error('Refusing to start. Fix these settings:\n - ' + problems.join('\n - '))
    process.exit(1)
  }
}
