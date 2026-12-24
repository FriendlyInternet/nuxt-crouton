/**
 * T1 (#5628) — the page editor's layout box opens at the author's own width on a phone
 * (edits count up to 479, or the nearest point at or above), and at the base on a laptop.
 *
 * `startWidth` is the function `Layout.vue` calls with its measured width; the mount tests
 * in `Layout.width.test.ts` go through the component itself.
 */
import { describe, it, expect } from 'vitest'
import { startWidth } from '../layout-start-width'

describe('startWidth (#5628)', () => {
  // covers: T1
  it('a phone without points: shown at its own width, edits 479', () => {
    expect(startWidth(356, [])).toEqual({ shown: 356, edit: 479 })
  })
  // covers: T1
  it('a phone with a point at 400: edits 400', () => {
    expect(startWidth(356, [400])).toEqual({ shown: 356, edit: 400 })
  })
  // covers: T1
  it('a phone with only a point at 850: edits 479 (never above the phone top)', () => {
    expect(startWidth(356, [850])).toEqual({ shown: 356, edit: 479 })
  })
  // covers: T1
  it('400.4 px with a point at 400: rounds down, shown 400, edits 400', () => {
    expect(startWidth(400.4, [400])).toEqual({ shown: 400, edit: 400 })
  })
  // covers: T1
  it('not measured yet (0): the base', () => {
    expect(startWidth(0, [479])).toEqual({ shown: 960, edit: 960 })
  })
  // covers: T1
  it('a laptop column of 800: shown 960 (scaled), edits 960', () => {
    expect(startWidth(800, [479, 850])).toEqual({ shown: 960, edit: 960 })
  })
  // covers: T1
  it('a wide column of 1100: shown 1100, edits the base', () => {
    expect(startWidth(1100, [])).toEqual({ shown: 1100, edit: 960 })
  })
})
