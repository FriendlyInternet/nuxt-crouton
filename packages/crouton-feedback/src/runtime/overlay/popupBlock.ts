import { isFeedbackUiTarget } from './modalPassthrough'

/**
 * Is a pop-up (UModal / USlideover / any Reka dialog) blocking the page? (#4686)
 *
 * True when the body has `pointer-events: none` (a modal Reka layer is open) AND
 * there is an open `[role="dialog"]` that is not our own UI. The `role="dialog"`
 * part matters: the initials menu is a modal `UDropdownMenu` (`role="menu"`) and
 * also sets body pointer-events to none — that must NOT count, or the 👓 would
 * come back every time the initials menu opens.
 */
export function isPageBlockedByPopup(doc: Document = document): boolean {
  if (doc.body?.style.pointerEvents !== 'none') return false
  return [...doc.querySelectorAll('[role="dialog"]')].some(el => !isFeedbackUiTarget(el))
}
