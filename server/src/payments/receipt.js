import PDFDocument from 'pdfkit'

// Builds a payment receipt / invoice PDF in memory. Built-in fonts only, so amounts are written as "INR n".
export function receiptPdf(inv) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Receipt ${inv.number}`, Author: 'CareBridge' } })
    const chunks = []
    doc.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks))).on('error', reject)
    const inr = (n) => `INR ${Number(n).toLocaleString('en-IN')}`
    doc.fillColor('#0b4f4a').fontSize(22).text('CareBridge', { continued: false })
    doc.fillColor('#111').fontSize(11).text(inv.status === 'paid' ? 'Payment receipt' : 'Invoice').moveDown(0.5)
    doc.fontSize(10).fillColor('#444')
    for (const [k, v] of [['Number', inv.number], ['Date', inv.date], ['Patient', inv.patient_name], ['Visit', `${inv.doctor_name}, ${inv.visit_date}`]])
      doc.text(`${k}: ${v}`)
    doc.moveDown()
    const y0 = doc.y
    doc.fillColor('#0b4f4a').font('Helvetica-Bold').text('Description', 50, y0).text('Amount', 400, y0, { width: 145, align: 'right' })
    doc.moveTo(50, y0 + 14).lineTo(545, y0 + 14).strokeColor('#0f766e').stroke()
    doc.font('Helvetica').fillColor('#111')
    let y = y0 + 22
    for (const it of inv.items) { doc.text(it.description, 50, y, { width: 340 }).text(inr(it.amount), 400, y, { width: 145, align: 'right' }); y += 18 }
    doc.moveTo(50, y).lineTo(545, y).strokeColor('#cccccc').stroke(); y += 8
    const row = (label, val, bold) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(label, 50, y).text(val, 400, y, { width: 145, align: 'right' }); y += 18 }
    row('Total', inr(inv.total), true)
    if (inv.insurance_approved > 0) { row('Covered by insurance', `- ${inr(inv.insurance_approved)}`); row('Payable by patient', inr(inv.payable), true) }
    y += 10
    doc.font('Helvetica').fillColor('#111')
    if (inv.payment) doc.text(`Paid on ${inv.payment.date} via ${inv.payment.method}. Reference: ${inv.payment.txn_id}`, 50, y)
    else doc.text('Status: UNPAID', 50, y)
    doc.fontSize(8).fillColor('#777').text('This is a computer-generated document and needs no signature.', 50, 760, { align: 'center', width: 495 })
    doc.end()
  })
}
