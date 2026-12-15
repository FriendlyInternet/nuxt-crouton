/**
 * E5 (#4762) — `withTreeExtras` carries the tree's `breakpoints` next to `sources`,
 * so the tree `CroutonLayout` emits after an edit never drops per-size checkpoints.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutBreakpoint, LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { withTreeExtras } from '../layout-tree-extras'

const root: LayoutNode = {
  type: 'split',
  direction: 'horizontal',
  children: [
    { type: 'leaf', blockId: 'a', source: 'bookings' },
    { type: 'leaf', blockId: 'b' },
  ],
}
const sources = { bookings: { options: { scope: 'personal' } } }
const breakpoints: LayoutBreakpoint[] = [
  { minWidth: 480, collapsed: ['a'] },
  { minWidth: 720, collapsed: [], root: { type: 'leaf', blockId: 'b' } },
]

describe('withTreeExtras', () => {
  it('keeps breakpoints (unchanged, checkpoint roots included) and sources', () => {
    const t = withTreeExtras(root, sources, breakpoints)
    expect(t).toEqual({ renderer: 'panes', root, sources, breakpoints })
    expect(t.breakpoints).toBe(breakpoints)
  })

  it('omits empty sources and empty breakpoints', () => {
    expect(withTreeExtras(root, {}, [])).toEqual({ renderer: 'panes', root })
    expect(withTreeExtras(root, undefined, undefined)).toEqual({ renderer: 'panes', root })
    expect(withTreeExtras(root, undefined)).toEqual({ renderer: 'panes', root })
    expect(Object.keys(withTreeExtras(root, {}, []))).toEqual(['renderer', 'root'])
  })

  it('keeps breakpoints when there are no sources', () => {
    expect(withTreeExtras(root, undefined, breakpoints)).toEqual({ renderer: 'panes', root, breakpoints })
  })

  it('(#5015 S2) keeps `foldedOpen: \'page\'`; leaving it out adds no key', () => {
    expect(withTreeExtras(root, sources, breakpoints, 'page')).toEqual({ renderer: 'panes', root, sources, breakpoints, foldedOpen: 'page' })
    expect(withTreeExtras(root, undefined, undefined, 'page')).toEqual({ renderer: 'panes', root, foldedOpen: 'page' })
    expect(withTreeExtras(root, sources, breakpoints)).not.toHaveProperty('foldedOpen')
    expect(withTreeExtras(root, sources, breakpoints, undefined)).not.toHaveProperty('foldedOpen')
  })
})
