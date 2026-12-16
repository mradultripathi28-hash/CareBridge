# Assistant navigation and accessibility

## Assistant (still rule-based)
- It routes people to the right page and never diagnoses or advises on medicines. Emergency and self-harm wording is answered first, with 112 and Tele-MANAS.
- Links now go to the exact dashboard tab (`/patient?tab=billing`, `records`, `labs`, `payments`, `insurance`, `appointments`). New topics: privacy and data download, notification settings. The out-of-date "password reset not available" answer was fixed.
- **No LLM is connected.** Adding one needs an API key, a data-handling review (patient questions would leave the server) and tests that the emergency and no-advice rules stay in front of it. Not done on purpose.

## Accessibility pass (what changed)
- Skip-to-content link; the main area is a focus target.
- Visible keyboard focus on every control; reduced-motion respected.
- Tabs: labelled tab lists, arrow/Home/End keys, only the active tab is in the tab order, focus follows the selection.
- Assistant: dialog role, focus moves to the message box on open, Escape closes and returns focus to the button, message list is a live log.
- Registration consent checkbox has a text label and a link to the notice.

## Not done
- No automated accessibility audit (axe/Lighthouse) or screen-reader test was run; only the keyboard behaviour above was checked in a browser. Colour contrast was not measured. Modals elsewhere (booking, claims, payments) were not given focus traps.
