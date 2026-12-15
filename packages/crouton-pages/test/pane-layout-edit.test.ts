/**
 * #4762 — the pane block's "Edit layout" round trip, as pure functions.
 *
 * The full-screen editor seeds from the block's `attrs.layout` (`seedPaneLayout`),
 * edits a copy with crouton-layout's breakpoint helpers, and on Done writes back
 * only when the copy differs (`isSameLayout`). These cases pin that the block's
 * data wiring (`sources`, each leaf's `source` / `config` / `collapse`) and its
 * breakpoints survive, and that an untouched edit is recognised as untouched.
 *
 * Imports by relative path, like the other pages tests, so no Nuxt auto-imports.
 */
import { describe, it, expect } from 'vitest'
import { reactive } from 'vue'
import type { LayoutNode, LayoutTree } from '../../crouton-core/app/types/layout'
import { seedPaneLayout, isSameLayout } from '../app/utils/pane-layout-edit'
import { patchBreakpoint } from '../../crouton-layout/app/utils/layout-responsive'

const original = (): LayoutTree => ({
  renderer: 'panes',
  root: {
    type: 'split',
    direction: 'horizontal',
    children: [
      { type: 'leaf', blockId: 'bookings-list', source: 'bookings', config: { title: 'Mine' }, collapse: { edge: 'left', affordance: 'tab' } },
      { type: 'leaf', blockId: 'bookings-calendar', source: 'bookings' },
    ],
  },
  breakpoints: [{ minWidth: 720, collapsed: [] }],
  sources: { bookings: { options: { scope: 'personal' } } },
})

function leaves(n: LayoutNode): Extract<LayoutNode, { type: 'leaf' }>[] {
  if (n.type === 'leaf') return [n]
  if (n.type === 'split') return n.children.flatMap(leaves)
  return []
}

describe('seedPaneLayout', () => {
  it('E1 — returns a deep copy equal to the tree; mutating it leaves the original untouched', () => {
    const input = original()
    const seed = seedPaneLayout(input)!
    expect(seed).toEqual(original())
    expect(seed).not.toBe(input)

    seed.sources!.bookings!.options!.scope = 'team'
    seed.breakpoints![0]!.collapsed!.push('bookings-list')
    ;(seed.root as { children: LayoutNode[] }).children[0]!.defaultSize = 10
    expect(input).toEqual(original())
  })

  it('E2 — a breakpoint patch keeps the sources map and every leaf source, and adds the 480 checkpoint', () => {
    const seed = seedPaneLayout(original())!
    const patched = patchBreakpoint(seed, 480, { collapsed: ['bookings-list'] })
    expect(patched.sources).toEqual({ bookings: { options: { scope: 'personal' } } })
    expect(leaves(patched.root).map(l => l.source)).toEqual(['bookings', 'bookings'])
    expect(patched.breakpoints!.find(b => b.minWidth === 480)).toEqual({ minWidth: 480, collapsed: ['bookings-list'] })
    expect(patched.breakpoints!.map(b => b.minWidth)).toEqual([480, 720])
  })

  it('E3 — null, {} and an invalid tree give null', () => {
    expect(seedPaneLayout(null)).toBeNull()
    expect(seedPaneLayout(undefined)).toBeNull()
    expect(seedPaneLayout({})).toBeNull()
    expect(seedPaneLayout({ renderer: 'grid', root: { type: 'leaf', blockId: 'a' } })).toBeNull()
    expect(seedPaneLayout({ renderer: 'panes', root: { type: 'bogus' } })).toBeNull()
  })

  it('E4 — a reactive tree (TipTap attrs through Vue props) gives a deep copy and does not throw', () => {
    const input = reactive(original())
    let seed: LayoutTree | null = null
    expect(() => { seed = seedPaneLayout(input) }).not.toThrow()
    expect(seed).toEqual(original())
    expect(seed).not.toBe(input)

    seed!.sources!.bookings!.options!.scope = 'team'
    expect(input.sources!.bookings!.options!.scope).toBe('personal')
  })
})

describe('isSameLayout', () => {
  it('E4 — true for two seeds of the same input, false after a patch', () => {
    const seed = seedPaneLayout(original())!
    expect(isSameLayout(seed, seedPaneLayout(original()))).toBe(true)
    // The sanitizer reorders leaf keys; equality must not depend on key order.
    expect(isSameLayout(seed, original())).toBe(true)
    expect(isSameLayout(seed, patchBreakpoint(seed, 480, { collapsed: ['bookings-list'] }))).toBe(false)
  })
})
