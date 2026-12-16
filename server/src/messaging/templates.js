const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const FOOTER = 'You are receiving this because you have a CareBridge account. You can change which messages you get under Insurance & profile > Notifications.'

// Plain notification e-mail: the same short text shown in the app, nothing more.
export function notificationEmail({ title, body }) {
  return {
    subject: String(title).slice(0, 150),
    text: `${title}\n\n${body ?? ''}\n\n--\n${FOOTER}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2 style="color:#0f766e;margin:0 0 12px">${esc(title)}</h2><p style="font-size:15px;line-height:1.5">${esc(body)}</p><hr style="border:none;border-top:1px solid #ddd;margin:20px 0"><p style="font-size:12px;color:#666">${esc(FOOTER)}</p></div>`,
  }
}

// Account-security mail (reset / invite): sent regardless of notification preferences. The link is only ever in job data.
export function securityEmail({ subject, text }) {
  const html = esc(text).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
  return { subject, text, html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;font-size:15px;line-height:1.5">${html}</div>` }
}
