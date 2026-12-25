import { Icon } from './icons.jsx'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { post } from './api.js'

const START = [{ from: 'bot', text: "Hi! I can help you book appointments and find your records, bills and insurance. I can't give medical advice. In an emergency call 112.", actions: [] }]
const QUICK = ['Book an appointment', 'I have a skin rash', 'Where is my prescription?', 'How do I pay my bill?']

export default function Assistant() {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState(START)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef(null)
  const input = useRef(null)
  const opener = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [msgs, open])
  useEffect(() => { if (open) input.current?.focus() }, [open])
  const close = () => { setOpen(false); opener.current?.focus() }

  const send = async (m) => {
    const message = m.trim()
    if (!message || busy) return
    setText(''); setBusy(true)
    setMsgs((x) => [...x, { from: 'me', text: message }])
    try {
      const r = await post('/assistant', { message })
      setMsgs((x) => [...x, { from: 'bot', text: r.reply, actions: r.actions, emergency: r.emergency }])
    } catch (e) {
      setMsgs((x) => [...x, { from: 'bot', text: e.message, actions: [] }])
    } finally { setBusy(false) }
  }

  return (
    <>
      {open && (
        <section role="dialog" aria-label="CareBridge assistant" onKeyDown={(e) => { if (e.key === 'Escape') close() }} className="fixed right-4 bottom-20 z-40 flex h-[28rem] max-h-[75vh] w-80 max-w-[calc(100vw-2rem)] flex-col rounded-xl border border-gray-200 bg-white shadow-2xl">
          <header className="flex items-center justify-between rounded-t-xl bg-brand-dark px-4 py-2.5 text-white">
            <span className="font-semibold">CareBridge assistant</span>
            <button aria-label="Close assistant" onClick={close} className="p-1"><Icon name="close" /></button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto p-3" role="log" aria-live="polite">
            {msgs.map((m, i) => (
              <div key={i} className={m.from === 'me' ? 'text-right' : ''}>
                <p className={`inline-block max-w-[90%] rounded-lg px-3 py-2 text-left text-sm ${m.from === 'me' ? 'bg-brand text-white' : m.emergency ? 'border border-red-300 bg-red-50 text-red-900' : 'bg-gray-100'}`}>{m.text}</p>
                {m.actions?.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.actions.map((a) => <Link key={a.label} to={a.to} onClick={() => setOpen(false)} className="rounded-full border border-brand px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand-soft">{a.label}</Link>)}
                  </div>
                )}
              </div>
            ))}
            {msgs.length === 1 && <div className="flex flex-wrap gap-1.5">{QUICK.map((q) => <button key={q} onClick={() => send(q)} className="rounded-full bg-brand-soft px-2.5 py-1 text-xs text-brand-dark">{q}</button>)}</div>}
            <div ref={end} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(text) }} className="flex gap-2 border-t p-2">
            <input ref={input} aria-label="Message" className="input" maxLength={500} placeholder="Ask about booking, bills…" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn" disabled={busy || !text.trim()}>Send</button>
          </form>
          <p className="px-3 pb-2 text-[10px] text-gray-400">Not medical advice. Messages are not stored.</p>
        </section>
      )}
      <button ref={opener} onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Close assistant' : 'Open assistant'}
        className="fixed right-4 bottom-4 z-40 rounded-full bg-brand px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-brand-dark"><span className="flex items-center gap-2"><Icon name="message" />Help</span></button>
    </>
  )
}
