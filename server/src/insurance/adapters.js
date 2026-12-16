// Insurer integration contract. A provider row names an adapter; the adapter decides how a submitted claim reaches the insurer.
//   submit(claim) -> { mode: 'manual' }  (clinic staff review and decide inside CareBridge)
// Only "manual" exists. There is deliberately no simulated insurer: a real adapter (a TPA or insurer API) must be written
// against that insurer's documentation and credentials, added here, and only then can a provider be switched to it.
export const ADAPTERS = {
  manual: { label: 'Manual review by clinic staff', async submit() { return { mode: 'manual' } } },
}
export const adapterFor = (name) => ADAPTERS[name] ?? ADAPTERS.manual
