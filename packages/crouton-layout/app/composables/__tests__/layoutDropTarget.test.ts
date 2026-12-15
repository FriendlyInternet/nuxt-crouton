/**
 * #5188 L1 — `dropTargetAt(el)` reads the drop target under a finger from the DOM the
 * editor already renders: a pane drop zone (`data-drop-edge` + `data-pane-path`) or the
 * empty layout's drop box (`data-testid="empty-drop"`).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { dropTargetAt } from '../useLayoutTouchDrag'

afterEach(() => {
  document.body.innerHTML = ''
})

function el(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.appendChild(host)
  return host
}

describe('L1 dropTargetAt', () => {
  it('a pane zone and a child inside it → its path and edge', () => {
    const host = el('<div data-drop-edge="right" data-pane-path="0.1"><span id="c">→</span></div>')
    expect(dropTargetAt(host.querySelector('[data-drop-edge]'))).toEqual({ path: [0, 1], edge: 'right' })
    expect(dropTargetAt(host.querySelector('#c'))).toEqual({ path: [0, 1], edge: 'right' })
  })

  it('the root pane (data-pane-path="") → path []', () => {
    const host = el('<div data-drop-edge="left" data-pane-path=""></div>')
    expect(dropTargetAt(host.querySelector('[data-drop-edge]'))).toEqual({ path: [], edge: 'left' })
  })

  it('the empty layout drop box and its child → root, center', () => {
    const host = el('<div data-testid="empty-drop"><div><span id="c">drop</span></div></div>')
    expect(dropTargetAt(host.querySelector('[data-testid="empty-drop"]'))).toEqual({ path: [], edge: 'center' })
    expect(dropTargetAt(host.querySelector('#c'))).toEqual({ path: [], edge: 'center' })
  })

  it('an unrelated element or null → null', () => {
    const host = el('<p id="text">page text</p>')
    expect(dropTargetAt(host.querySelector('#text'))).toBeNull()
    expect(dropTargetAt(null)).toBeNull()
  })
})
