// E-mail (Resend) and SMS (MSG91) adapters. Each is selected and configured only through environment variables,
// and each reports honestly whether it is configured: with no provider nothing is "sent".
//   EMAIL_PROVIDER=resend  RESEND_API_KEY  EMAIL_FROM ("CareBridge <noreply@your-verified-domain>")  RESEND_WEBHOOK_SECRET
//   SMS_PROVIDER=msg91     MSG91_AUTH_KEY  SMS_TEMPLATE_REMINDER / SMS_TEMPLATE_BILLING (DLT-registered MSG91 template ids)
//   RESEND_API_BASE / MSG91_API_BASE override the endpoints (tests only)
export class ProviderError extends Error {
  constructor(message, { retryable }) { super(message); this.retryable = retryable }
}

export const emailConfigured = () => process.env.EMAIL_PROVIDER === 'resend' && Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM)
export const smsConfigured = () => process.env.SMS_PROVIDER === 'msg91' && Boolean(process.env.MSG91_AUTH_KEY)
export const smsTemplateId = (name) => process.env[`SMS_TEMPLATE_${String(name).toUpperCase()}`] ?? ''

async function post(url, headers, body) {
  let res
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) })
  } catch { throw new ProviderError('provider unreachable', { retryable: true }) }
  const data = await res.json().catch(() => null)
  return { res, data }
}

// 429 and 5xx are worth retrying; other 4xx (bad address, bad key, bad request) will not fix themselves.
const failure = (res, what) => new ProviderError(`${what} responded ${res.status}`, { retryable: res.status === 429 || res.status >= 500 })

export const resend = {
  name: 'resend',
  async send({ to, subject, text, html, idempotencyKey }) {
    const base = (process.env.RESEND_API_BASE ?? 'https://api.resend.com').replace(/\/+$/, '')
    const { res, data } = await post(`${base}/emails`, { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Idempotency-Key': idempotencyKey },
      { from: process.env.EMAIL_FROM, to: [to], subject, text, html })
    if (!res.ok || !data?.id) throw failure(res, 'resend')
    return { providerId: data.id }
  },
}

// Indian mobile numbers: 10 digits (optionally +91 / 0 prefix) become 91XXXXXXXXXX. Anything else must already be an international number.
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/[^\d]/g, '')
  if (d.length === 10) d = '91' + d
  else if (d.length === 11 && d.startsWith('0')) d = '91' + d.slice(1)
  if (d.startsWith('91') && d.length !== 12) return null
  return /^\d{11,15}$/.test(d) ? d : null
}

// MSG91 "Flow" API. Request shape follows MSG91's public documentation; it has NOT been exercised against the live service.
// India requires the message text to be a DLT-registered template, so only template ids + variables are sent.
export const msg91 = {
  name: 'msg91',
  async send({ to, templateId, vars }) {
    const base = (process.env.MSG91_API_BASE ?? 'https://control.msg91.com').replace(/\/+$/, '')
    const recipient = { mobiles: to }
    vars.forEach((v, i) => { recipient[`var${i + 1}`] = String(v ?? '').slice(0, 30) })
    const { res, data } = await post(`${base}/api/v5/flow`, { authkey: process.env.MSG91_AUTH_KEY },
      { template_id: templateId, short_url: '0', recipients: [recipient] })
    if (!res.ok) throw failure(res, 'msg91')
    if (data?.type !== 'success') throw new ProviderError('msg91 rejected the message', { retryable: false })
    return { providerId: String(data.message ?? '') }
  },
}
