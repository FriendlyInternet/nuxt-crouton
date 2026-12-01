// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { isPageBlockedByPopup } from '../src/runtime/overlay/popupBlock'

afterEach(() => {
  document.body.innerHTML = ''
  document.body.style.pointerEvents = ''
})

describe('isPageBlockedByPopup', () => {
  // covers: P1 (T3)
  it('is true with body pointer-events none and an open dialog in the page', () => {
    document.body.innerHTML = '<div role="dialog">Create item</div>'
    document.body.style.pointerEvents = 'none'
    expect(isPageBlockedByPopup(document)).toBe(true)
  })

  // covers: P2 (T3)
  it('is false when only a menu (the initials menu) is open', () => {
    document.body.innerHTML = '<div role="menu"><div role="menuitem">Developer</div></div>'
    document.body.style.pointerEvents = 'none'
    expect(isPageBlockedByPopup(document)).toBe(false)
  })

  // covers: P3 (T3)
  it('is false when the only dialog is our own UI', () => {
    document.body.innerHTML = '<div data-crouton-ui><div role="dialog">Feedback tools</div></div>'
    document.body.style.pointerEvents = 'none'
    expect(isPageBlockedByPopup(document)).toBe(false)
  })

  // covers: nothing open (T3)
  it('is false with nothing open', () => {
    expect(isPageBlockedByPopup(document)).toBe(false)
    // a dialog element alone (no modal layer) does not block the page either
    document.body.innerHTML = '<div role="dialog">non-modal</div>'
    expect(isPageBlockedByPopup(document)).toBe(false)
  })
})
