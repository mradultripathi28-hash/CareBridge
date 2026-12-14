import { createHmac, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../util.js'

// Razorpay integration over its REST API (no SDK, so there is nothing extra to trust or keep updated).
// Secrets come only from the environment and are never sent to the browser or written to logs.
//   RAZORPAY_KEY_ID          public key id (also given to Checkout in the browser)
//   RAZORPAY_KEY_SECRET      server-side API secret and checkout-signature key
//   RAZORPAY_WEBHOOK_SECRET  separate secret set on the webhook in the Razorpay dashboard
//   RAZORPAY_API_BASE        override for tests only (default https://api.razorpay.com/v1)
export const mode = () => process.env.PAYMENT_PROVIDER ?? 'mock'
export const isRazorpay = () => mode() === 'razorpay'
export const keyId = () => process.env.RAZORPAY_KEY_ID ?? ''
const keySecret = () => process.env.RAZORPAY_KEY_SECRET ?? ''
const webhookSecret = () => process.env.RAZORPAY_WEBHOOK_SECRET ?? ''
const base = () => (process.env.RAZORPAY_API_BASE ?? 'https://api.razorpay.com/v1').replace(/\/+$/, '')

async function call(method, path, body) {
  let res
  try {
    res = await fetch(base() + path, {
      method,
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64'),
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new HttpError(502, 'The payment gateway could not be reached. Please try again.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    // Log the gateway's reason for operators, but do not echo it (or any credential) to the user.
    console.error(`razorpay ${method} ${path} -> ${res.status} ${data?.error?.code ?? ''}`)
    throw new HttpError(res.status === 404 ? 404 : 502, 'The payment gateway rejected the request.')
  }
  return data
}

// amountRupees is a whole number of rupees, like every amount in this app. Razorpay wants paise.
export const createOrder = ({ amountRupees, receipt, notes }) =>
  call('POST', '/orders', { amount: amountRupees * 100, currency: 'INR', receipt, notes })
export const fetchPayment = (paymentId) => call('GET', `/payments/${encodeURIComponent(paymentId)}`)
export const fetchOrderPayments = (orderId) => call('GET', `/orders/${encodeURIComponent(orderId)}/payments`)

const hmac = (secret, data) => createHmac('sha256', secret).update(data).digest('hex')
function safeEqualHex(a, b) {
  const x = Buffer.from(String(a ?? ''), 'utf8'), y = Buffer.from(String(b ?? ''), 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

// Signature Checkout returns to the browser: HMAC_SHA256(order_id + "|" + payment_id, key_secret).
export const verifyCheckoutSignature = (orderId, paymentId, signature) =>
  Boolean(keySecret()) && safeEqualHex(hmac(keySecret(), `${orderId}|${paymentId}`), signature)

// Webhook signature: HMAC_SHA256(raw request body, webhook secret). Must use the exact bytes received.
export const verifyWebhookSignature = (rawBody, signature) =>
  Boolean(webhookSecret()) && Buffer.isBuffer(rawBody) && safeEqualHex(hmac(webhookSecret(), rawBody), signature)
