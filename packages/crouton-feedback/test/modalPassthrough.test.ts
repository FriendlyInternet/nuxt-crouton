// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent } from 'vue'
import { hideOthers } from 'aria-hidden'
import { isFeedbackUiTarget, installModalPassthrough } from '../src/runtime/overlay/modalPassthrough'
import { mountOverlayInBody } from '../src/runtime/overlay/mount'

// Fixtures: a launcher button (our UI), an eruda host + inner element, and a plain page div.
function setup() {
  document.body.innerHTML = `
    <div data-crouton-ui><button id="launcher">glasses</button></div>
    <div id="backdrop">page</div>
  `
  const eruda = document.createElement('div')
  eruda.id = 'eruda'
  const inner = document.createElement('textarea')
  eruda.appendChild(inner)
  document.documentElement.appendChild(eruda)
  return {
    launcher: document.getElementById('launcher')!,
    backdrop: document.getElementById('backdrop')!,
    eruda,
    erudaInner: inner,
  }
}

/** Dispatch a Reka-shaped outside event on `target`; report what a target listener (Reka) saw. */
function dispatchOutside(name: string, target: Element): boolean {
  let prevented: boolean | null = null
  const listener = (e: Event) => { prevented = e.defaultPrevented }
  target.addEventListener(name, listener)
  const ev = new CustomEvent(name, { bubbles: false, cancelable: true, detail: { originalEvent: { target } } })
  target.dispatchEvent(ev)
  target.removeEventListener(name, listener)
  return prevented as unknown as boolean
}

let teardown: (() => void) | null = null

afterEach(() => {
  teardown?.()
  teardown = null
  document.body.innerHTML = ''
  document.getElementById('eruda')?.remove()
})

describe('isFeedbackUiTarget (T1)', () => {
  it('matches [data-crouton-ui] and #eruda (incl. the host), nothing else', () => {
    const { launcher, backdrop, eruda, erudaInner } = setup()
    expect(isFeedbackUiTarget(launcher)).toBe(true)
    expect(isFeedbackUiTarget(eruda)).toBe(true)
    expect(isFeedbackUiTarget(erudaInner)).toBe(true)
    expect(isFeedbackUiTarget(backdrop)).toBe(false)
    expect(isFeedbackUiTarget(null)).toBe(false)
    expect(isFeedbackUiTarget(window)).toBe(false)
  })
})

describe('installModalPassthrough — dismiss guard (T2)', () => {
  for (const name of ['dismissableLayer.pointerDownOutside', 'dismissableLayer.focusOutside']) {
    it(`prevents ${name} on our UI only, and stops after teardown`, () => {
      const { launcher, backdrop } = setup()
      teardown = installModalPassthrough(window)
      expect(dispatchOutside(name, launcher), 'launcher tap keeps the dialog open').toBe(true)
      expect(dispatchOutside(name, backdrop), 'backdrop tap still closes').toBe(false)
      teardown()
      teardown = null
      expect(dispatchOutside(name, launcher), 'no guard after teardown').toBe(false)
    })
  }

  it('is idempotent — a second install returns the same teardown', () => {
    teardown = installModalPassthrough(window)
    expect(installModalPassthrough(window)).toBe(teardown)
  })
})

describe('installModalPassthrough — focus trap passthrough (T3)', () => {
  it('hides focusin on eruda / focusout toward our UI from a document listener (FocusScope stand-in)', () => {
    const { launcher, backdrop, erudaInner } = setup()
    teardown = installModalPassthrough(window)
    const seen: string[] = []
    const onIn = (e: Event) => seen.push(`in:${(e.target as Element).id || (e.target as Element).tagName}`)
    const onOut = (e: Event) => seen.push(`out:${(e as FocusEvent).relatedTarget ? 'rel' : 'none'}`)
    document.addEventListener('focusin', onIn)
    document.addEventListener('focusout', onOut)
    try {
      erudaInner.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      backdrop.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      backdrop.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: launcher }))
      launcher.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: backdrop }))
    } finally {
      document.removeEventListener('focusin', onIn)
      document.removeEventListener('focusout', onOut)
    }
    expect(seen).toEqual(['in:backdrop', 'out:rel'])
  })
})

describe('mountOverlayInBody container (T5)', () => {
  it('is tappable over a modal and marked as our UI', () => {
    mountOverlayInBody(defineComponent({ render: () => null }), null, '__t5_root')
    const c = document.getElementById('__t5_root')!
    expect(c.style.pointerEvents).toBe('auto')
    expect(c.hasAttribute('data-crouton-ui')).toBe(true)
  })
})

describe('mountOverlayInBody container stays in the a11y tree over a modal (T1)', () => {
  it('is skipped by hideOthers (Reka\'s aria-hidden sweep) while a plain sibling is hidden', () => {
    mountOverlayInBody(defineComponent({ render: () => null }), null, '__t1_root')
    const c = document.getElementById('__t1_root')!
    const sibling = document.createElement('div')
    sibling.id = 'page'
    document.body.appendChild(sibling)
    const modal = document.createElement('div')
    modal.id = 'modal'
    document.body.appendChild(modal)
    const undo = hideOthers(modal)
    try {
      expect(c.getAttribute('aria-hidden'), 'our overlay stays reachable').toBeNull()
      expect(sibling.getAttribute('aria-hidden'), 'the page is still hidden').toBe('true')
      expect(c.getAttribute('aria-live')).toBe('off')
    } finally {
      undo()
    }
  })
})
