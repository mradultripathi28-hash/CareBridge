import { api, get, post } from './api.js'

// Razorpay Checkout in the browser. The browser only collects the payment; the server decides whether
// the invoice is paid, after verifying the signature and asking Razorpay itself.
const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'
let loading
function loadScript() {
  if (window.Razorpay) return Promise.resolve()
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT; s.async = true
    s.onload = resolve
    s.onerror = () => { loading = null; s.remove(); reject(new Error('Could not load the payment window. Check your connection and try again.')) }
    document.head.appendChild(s)
  })
  return loading
}

export const paymentConfig = () => get('/billing/config')

// Resolves { status, invoice } once the attempt ends: 'paid' | 'pending' | 'cancelled' | 'failed'.
export async function payOnline(inv, user) {
  await loadScript()
  const key = crypto.randomUUID?.() ?? String(Date.now())
  const order = await api('POST', `/billing/${inv.id}/order`, {}, { 'Idempotency-Key': key })
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (fn, v) => { if (!settled) { settled = true; fn(v) } }
    const rz = new window.Razorpay({
      key: order.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
      name: 'CareBridge', description: `Invoice ${order.invoice}`,
      prefill: { name: user?.name, email: user?.email },
      theme: { color: '#0f766e' },
      handler: async (r) => {
        try { done(resolve, await post(`/billing/${inv.id}/verify`, r)) } catch (e) { done(reject, e) }
      },
      modal: {
        ondismiss: async () => {
          // Give a just-completed payment's handler a moment to run before treating this as a cancel.
          await new Promise((ok) => setTimeout(ok, 400))
          if (settled) return
          try { done(resolve, await post(`/billing/${inv.id}/cancel`)) } catch (e) { done(reject, e) }
        },
      },
    })
    rz.on('payment.failed', (resp) => { /* the customer can retry inside the window; the server learns the outcome from Razorpay */ void resp })
    rz.open()
  })
}
