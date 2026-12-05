const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// Opens a print-ready prescription (user can "Save as PDF" from the print dialog).
export function printPrescription(c) {
  const rows = c.prescriptions.map((p, i) => `<tr><td>${i + 1}</td><td><b>${esc(p.medicine)}</b></td><td>${esc(p.dosage)}</td><td>${esc(p.frequency)}</td><td>${esc(p.duration)}</td><td>${esc(p.instructions)}</td></tr>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Prescription ${esc(c.code)}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:40px;color:#111}h1{color:#0b4f4a;margin:0}
.meta{display:flex;justify-content:space-between;border-bottom:2px solid #0f766e;padding:8px 0 12px;margin-bottom:16px}
table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;font-size:14px}th{background:#e6f4f2}
.f{margin-top:40px;font-size:12px;color:#555}</style></head><body>
<div class="meta"><div><h1>CareBridge</h1><div>Prescription · ${esc(c.code)}</div></div>
<div style="text-align:right"><b>${esc(c.doctor_name)}</b><br>${esc(c.department)}<br>${esc(c.date)}</div></div>
<p><b>Patient:</b> ${esc(c.patient_name)}</p>
<p><b>Diagnosis:</b> ${esc(c.diagnosis)}</p>
${c.treatment_plan ? `<p><b>Treatment plan:</b> ${esc(c.treatment_plan)}</p>` : ''}
<table><thead><tr><th>#</th><th>Medicine</th><th>Dosage</th><th>Frequency</th><th>Duration</th><th>Instructions</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No medicines prescribed</td></tr>'}</tbody></table>
${c.follow_up_date ? `<p><b>Follow-up:</b> ${esc(c.follow_up_date)}</p>` : ''}
<p class="f">This is a computer-generated prescription from CareBridge. Follow your doctor's advice.</p>
<script>window.onload=()=>window.print()</script></body></html>`
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write(html); w.document.close()
  return true
}

export function printReceipt(inv) {
  const rows = inv.items.map((i) => `<tr><td>${esc(i.description)}</td><td style="text-align:right">₹${esc(i.amount)}</td></tr>`).join('')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(inv.number)}</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;margin:40px;color:#111}h1{color:#0b4f4a}table{width:100%;border-collapse:collapse;margin:16px 0}
td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}.t{font-weight:bold;font-size:18px}</style></head><body>
<h1>CareBridge</h1><p><b>${inv.status === 'paid' ? 'Payment receipt' : 'Invoice'}</b> · ${esc(inv.number)}<br>Date: ${esc(inv.date)}<br>Patient: ${esc(inv.patient_name)}<br>Visit: ${esc(inv.doctor_name)}, ${esc(inv.visit_date)}</p>
<table><thead><tr><th>Description</th><th style="text-align:right">Amount</th></tr></thead><tbody>${rows}
<tr class="t"><td>Total</td><td style="text-align:right">₹${esc(inv.total)}</td></tr>
${inv.insurance_approved > 0 ? `<tr><td>Covered by insurance</td><td style="text-align:right">− ₹${esc(inv.insurance_approved)}</td></tr><tr class="t"><td>Payable by patient</td><td style="text-align:right">₹${esc(inv.payable)}</td></tr>` : ''}</tbody></table>
${inv.payment ? `<p>Paid ${esc(inv.payment.date)} via ${esc(inv.payment.method)} · Ref ${esc(inv.payment.txn_id)}</p>` : '<p>Status: UNPAID</p>'}
<script>window.onload=()=>window.print()</script></body></html>`
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write(html); w.document.close()
  return true
}
