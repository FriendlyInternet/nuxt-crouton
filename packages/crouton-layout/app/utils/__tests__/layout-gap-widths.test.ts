/**
 * #5851 T5 — « Aperçu » needs the layout gap as a number: `nodeWidthsAt(root, width, r, reg, gap)`
 * takes the outer padding off the root (`width − 2·gap`) and one gap between each two drawn
 * children of a side-by-side row. `readLayoutGap` reads the gap as a worked-out length, never
 * the variable's text, and falls back to 12.
 *
 * Runs the real `layout-responsive` and `layout-gap` code.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import type { LayoutLeaf, LayoutNode } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { nodeWidthsAt } from '../layout-responsive'
import { LAYOUT_GAP_FALLBACK, readLayoutGap } from '../layout-gap'

const block = (id: string, minWidth?: number) => ({
  id, name: id, description: '', icon: '', component: 'TestBlock', ...(minWidth != null ? { minWidth } : {}),
})
const registry = {
  a: block('a', 100),
  b: block('b', 100),
  c: block('c', 100),
  wide: block('wide', 600),
} as unknown as CroutonLayoutBlockRegistry

const leaf = (blockId: string, defaultSize?: number, id?: string): LayoutLeaf =>
  ({ type: 'leaf', blockId, ...(id ? { id } : {}), ...(defaultSize != null ? { defaultSize } : {}) })
const row = (children: LayoutNode[], defaultSize?: number): LayoutNode =>
  ({ type: 'split', direction: 'horizontal', children, ...(defaultSize != null ? { defaultSize } : {}) })
const col = (children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'vertical', children })
const NONE = { collapsed: [] as string[], buttons: [] as string[] }

describe('T5 — nodeWidthsAt takes the layout gap (#5851)', () => {
  it('the root is the box minus two gaps: 524 → 500', () => {
    const root = leaf('a')
    expect(nodeWidthsAt(root, 524, NONE, registry, 12).get(root)).toBe(500)
  })

  it('a side-by-side row of two shares its width minus one gap (500 − 12 = 488)', () => {
    const a = leaf('a', 50)
    const b = leaf('b', 50)
    const root = row([a, b])
    const w = nodeWidthsAt(root, 524, NONE, registry, 12)
    expect(w.get(root)).toBe(500)
    expect(w.get(a)! + w.get(b)!).toBeCloseTo(488, 6)
    expect(w.get(a)).toBeCloseTo(244, 6)
  })

  it('a row of three takes off two gaps, shared by size', () => {
    const a = leaf('a', 25)
    const b = leaf('b', 25)
    const c = leaf('c', 50)
    const root = row([a, b, c])
    const w = nodeWidthsAt(root, 524, NONE, registry, 12)
    expect(w.get(a)).toBeCloseTo(119, 6)
    expect(w.get(c)).toBeCloseTo(238, 6)
  })

  it('an away child (a button) takes no width and no gap', () => {
    const a = leaf('a', 50)
    const btn = leaf('b', 25, 'btn')
    const c = leaf('c', 25)
    const root = row([a, btn, c])
    const w = nodeWidthsAt(root, 524, { collapsed: [], buttons: ['btn'] }, registry, 12)
    // Two drawn children → one gap: 500 − 12 = 488, shared 50 : 25.
    expect(w.get(btn)).toBe(0)
    expect(w.get(a)! + w.get(c)!).toBeCloseTo(488, 6)
    expect(w.get(a)).toBeCloseTo(488 * 2 / 3, 6)
  })

  it('a stacked split hands its whole width down (vertical, or a row below its floor)', () => {
    const a = leaf('a')
    const b = leaf('b')
    const v = col([a, b])
    const wv = nodeWidthsAt(v, 524, NONE, registry, 12)
    expect(wv.get(a)).toBe(500)
    expect(wv.get(b)).toBe(500)

    const x = leaf('wide', 50)
    const y = leaf('wide', 50)
    const r = row([x, y])
    const wr = nodeWidthsAt(r, 524, NONE, registry, 12)
    expect(wr.get(x)).toBe(500)
    expect(wr.get(y)).toBe(500)
  })

  it('a nested row inside a row takes off its own gap only', () => {
    const c = leaf('c', 50)
    const d = leaf('c', 50)
    const inner = row([c, d], 50)
    const a = leaf('a', 50)
    const root = row([a, inner])
    const w = nodeWidthsAt(root, 1024, NONE, registry, 12)
    // root 1000, shared (1000 − 12) / 2 = 494 each; inner shares 494 − 12 = 482.
    expect(w.get(inner)).toBeCloseTo(494, 6)
    expect(w.get(c)).toBeCloseTo(241, 6)
  })

  it('gap 0 (the default) gives the old numbers', () => {
    const a = leaf('a', 50)
    const b = leaf('b', 50)
    const root = row([a, b])
    const zero = nodeWidthsAt(root, 524, NONE, registry, 0)
    const none = nodeWidthsAt(root, 524, NONE, registry)
    expect(zero.get(root)).toBe(524)
    expect(zero.get(a)).toBe(262)
    expect([...none.values()]).toEqual([...zero.values()])
  })
})

describe('T5 — readLayoutGap reads a length, never the variable text (#5851)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('12 with no element', () => {
    expect(LAYOUT_GAP_FALLBACK).toBe(12)
    expect(readLayoutGap(null)).toBe(12)
    expect(readLayoutGap(undefined)).toBe(12)
  })

  it('the padding-left in px when it is a number', () => {
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '24px' }))
    expect(readLayoutGap({} as Element)).toBe(24)
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '9.6px' }))
    expect(readLayoutGap({} as Element)).toBeCloseTo(9.6, 6)
  })

  it('12 when the result is NaN or an empty string (the variable text, nothing drawn)', () => {
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: 'calc(0.25rem * 3)' }))
    expect(readLayoutGap({} as Element)).toBe(12)
    vi.stubGlobal('getComputedStyle', () => ({ paddingLeft: '' }))
    expect(readLayoutGap({} as Element)).toBe(12)
  })
})
