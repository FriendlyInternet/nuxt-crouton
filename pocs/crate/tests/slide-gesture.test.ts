import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSlideGesture, type SlideEvent } from '../app/utils/slide-gesture'

// Button 200 px wide starting at x=100.
const W = 200
const L = 100

describe('slide-over button gesture (#5804)', () => {
  it('a sideways move past the threshold is a slide reporting 0..1 across the button', () => {
    const g = createSlideGesture({ threshold: 10 })
    expect(g.down(150, 50, W, L)).toEqual([])
    expect(g.move(155, 50)).toEqual([]) // 5 px: not yet
    expect(g.move(161, 52)).toEqual([{ type: 'slide-start' }, { type: 'position', value: (161 - L) / W }])
    expect(g.move(200, 52)).toEqual([{ type: 'position', value: 0.5 }])
    expect(g.move(300, 52)).toEqual([{ type: 'position', value: 1 }])
  })

  it('clamps positions outside the button to 0..1', () => {
    const g = createSlideGesture()
    g.down(150, 0, W, L)
    g.move(170, 0)
    expect(g.move(-500, 0)).toEqual([{ type: 'position', value: 0 }])
    expect(g.move(9999, 0)).toEqual([{ type: 'position', value: 1 }])
  })

  it('a mostly vertical move is no slide and no tap (page scroll)', () => {
    const g = createSlideGesture()
    g.down(150, 50, W, L)
    expect(g.move(153, 70)).toEqual([])
    // once vertical won, a later sideways move is still not a slide
    expect(g.move(250, 72)).toEqual([])
    expect(g.up()).toEqual([])
  })

  it('a sideways move that is not more sideways than vertical is no slide', () => {
    const g = createSlideGesture()
    g.down(150, 50, W, L)
    expect(g.move(165, 70)).toEqual([])
    expect(g.up()).toEqual([])
  })

  it('the release ending a slide is slide-end, never a tap', () => {
    const g = createSlideGesture()
    g.down(150, 50, W, L)
    g.move(180, 50)
    expect(g.up()).toEqual([{ type: 'slide-end' }])
  })

  it('a press without movement is a tap', () => {
    const g = createSlideGesture()
    g.down(150, 50, W, L)
    expect(g.move(152, 51)).toEqual([]) // jitter under the threshold
    expect(g.up()).toEqual([{ type: 'tap' }])
  })

  it('a cancelled press is not a tap; a cancelled slide ends', () => {
    const g = createSlideGesture()
    g.down(150, 50, W, L)
    expect(g.cancel()).toEqual([])
    g.down(150, 50, W, L)
    g.move(190, 50)
    expect(g.cancel()).toEqual([{ type: 'slide-end' }])
  })
})

describe('sliding changes nothing else (#5804 rule)', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch })

  it('a whole slide sends no request and only reports slide-start/position/slide-end', () => {
    const spy = vi.fn()
    globalThis.fetch = spy as unknown as typeof fetch
    const g = createSlideGesture()
    const events: SlideEvent[] = [
      ...g.down(110, 10, W, L),
      ...g.move(125, 11),
      ...g.move(160, 12),
      ...g.move(240, 12),
      ...g.move(290, 13),
      ...g.up()
    ]
    expect(spy).not.toHaveBeenCalled()
    expect(events.length).toBeGreaterThan(2)
    for (const e of events) expect(['slide-start', 'position', 'slide-end']).toContain(e.type)
    expect(events.at(0)).toEqual({ type: 'slide-start' })
    expect(events.at(-1)).toEqual({ type: 'slide-end' })
  })
})
