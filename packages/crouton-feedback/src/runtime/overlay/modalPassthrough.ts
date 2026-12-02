/**
 * Keep the feedback UI usable while a modal Reka layer (UModal / USlideover /
 * UDrawer / UPopover) is open (#4616).
 *
 * A modal layer does three things that break our overlays:
 *  1. sets `body.style.pointerEvents = 'none'` — fixed by `mountOverlayInBody`
 *     giving each container `pointer-events:auto`;
 *  2. dismisses on any pointerdown/focus outside it — Reka dispatches a cancelable,
 *     non-bubbling `dismissableLayer.*Outside` CustomEvent on the target and skips
 *     the dismiss if it is `defaultPrevented`. A capture listener on `window` sees
 *     it first, so we prevent it when the target is our UI;
 *  3. its trapped FocusScope refocuses on any `focusin` outside (a `document`
 *     listener) — we stop that notification at window capture so focus can stay
 *     in eruda's console input.
 *
 * Event names mirror `reka-ui/dist/DismissableLayer/utils.js` (not exported).
 */

const POINTER_DOWN_OUTSIDE = 'dismissableLayer.pointerDownOutside'
const FOCUS_OUTSIDE = 'dismissableLayer.focusOutside'

/** Our own UI: anything marked `[data-crouton-ui]`, or eruda's `#eruda` host (shadow DOM). */
export function isFeedbackUiTarget(t: EventTarget | null | undefined): boolean {
  if (typeof Element === 'undefined' || !(t instanceof Element)) return false
  return t.closest('[data-crouton-ui], #eruda') !== null
}

let installedTeardown: (() => void) | null = null

/** Install the window capture guard once; returns a teardown (which also allows re-install). */
export function installModalPassthrough(win: Window = window): () => void {
  if (installedTeardown) return installedTeardown

  const onOutside = (e: Event) => {
    const detail = (e as CustomEvent<{ originalEvent?: Event }>).detail
    if (isFeedbackUiTarget(detail?.originalEvent?.target ?? null)) e.preventDefault()
  }
  const onFocusIn = (e: FocusEvent) => {
    if (isFeedbackUiTarget(e.target)) e.stopImmediatePropagation()
  }
  const onFocusOut = (e: FocusEvent) => {
    if (isFeedbackUiTarget(e.relatedTarget)) e.stopImmediatePropagation()
  }

  win.addEventListener(POINTER_DOWN_OUTSIDE, onOutside, true)
  win.addEventListener(FOCUS_OUTSIDE, onOutside, true)
  win.addEventListener('focusin', onFocusIn, true)
  win.addEventListener('focusout', onFocusOut, true)

  const teardown = () => {
    win.removeEventListener(POINTER_DOWN_OUTSIDE, onOutside, true)
    win.removeEventListener(FOCUS_OUTSIDE, onOutside, true)
    win.removeEventListener('focusin', onFocusIn, true)
    win.removeEventListener('focusout', onFocusOut, true)
    if (installedTeardown === teardown) installedTeardown = null
  }
  installedTeardown = teardown
  return teardown
}
