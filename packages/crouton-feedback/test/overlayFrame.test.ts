// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { isInsideFrame } from '../src/runtime/overlay/frame'
import { mountOverlayInBody } from '../src/runtime/overlay/mount'

const Comp = defineComponent({ render: () => h('span', 'overlay') })

const originalTop = Object.getOwnPropertyDescriptor(window, 'top')

function stubTop(value: unknown) {
  Object.defineProperty(window, 'top', { configurable: true, get: () => value })
}

afterEach(() => {
  if (originalTop) Object.defineProperty(window, 'top', originalTop)
  else delete (window as { top?: unknown }).top
  document.body.innerHTML = ''
})

describe('mountOverlayInBody inside a frame (#4701)', () => {
  it('mounts nothing when the window is inside a frame', () => {
    stubTop({})
    expect(window.self).not.toBe(window.top)
    mountOverlayInBody(Comp, null, 'x')
    expect(document.getElementById('x')).toBeNull()
    expect(document.body.children.length).toBe(0)
  })

  it('mounts #x in the top window', () => {
    stubTop(window.self)
    mountOverlayInBody(Comp, null, 'x')
    expect(document.getElementById('x')).not.toBeNull()
  })
})

describe('isInsideFrame', () => {
  it('is true when reading top throws (cross-origin parent)', () => {
    const w = { self: {} } as Record<string, unknown>
    Object.defineProperty(w, 'top', { get: () => { throw new Error('cross-origin') } })
    expect(isInsideFrame(w as unknown as Window)).toBe(true)
  })

  it('is false when self === top', () => {
    const w = {} as Record<string, unknown>
    w.self = w
    w.top = w
    expect(isInsideFrame(w as unknown as Window)).toBe(false)
  })
})
