export default function PrivacyNotice() {
  return (
    <article className="mx-auto max-w-3xl space-y-4 text-sm leading-relaxed">
      <h1 className="text-2xl font-bold text-brand-dark">Privacy notice</h1>
      <p className="rounded-lg bg-amber-50 p-3 text-amber-900"><b>Draft.</b> This describes what the software does today. The clinic running CareBridge must review and adapt it (with legal advice) before using it with real patients.</p>
      <h2 className="text-lg font-semibold">What we keep</h2>
      <p>Your account details (name, e-mail, phone), appointments, the notes, diagnoses and prescriptions your doctors record, lab results and report files, invoices and payment references (never card numbers), insurance policy and claim details, your notifications, and a security log of sign-ins and of who opened or downloaded records.</p>
      <h2 className="text-lg font-semibold">Why</h2>
      <p>To book and run your visits, keep your medical record, bill you, process insurance claims, remind you of appointments, and keep the service secure.</p>
      <h2 className="text-lg font-semibold">Who can see it</h2>
      <p>You; the doctors you have appointments with; lab and pharmacy staff for the work they do for you; and clinic administrators. Payment is handled by the payment provider; e-mail and SMS are sent through messaging providers, with as little detail as possible.</p>
      <h2 className="text-lg font-semibold">Your choices</h2>
      <ul className="list-disc pl-6">
        <li>Under <b>Insurance &amp; profile</b> you can turn e-mail on or off, opt in to SMS, and agree to or withdraw from sharing claim details with your insurer.</li>
        <li>You can download a copy of your data from the same page.</li>
        <li>To correct data or close your account, contact the clinic. Medical records may have to be kept for a period set by law.</li>
      </ul>
      <h2 className="text-lg font-semibold">Security</h2>
      <p>Connections are encrypted, passwords are stored hashed, and access to records is limited by role and logged.</p>
    </article>
  )
}
