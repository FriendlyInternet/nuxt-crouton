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
import { reactive, ref, isReactive, isProxy } from 'vue'
import type { LayoutNode, LayoutTree } from '../../crouton-core/app/types/layout'
import { seedPaneLayout, isSameLayout } from '../app/utils/pane-layout-edit'
import { patchBreakpoint } from '../../crouton-layout/app/utils/layout-responsive'
import { applySizes } from '../../crouton-layout/app/utils/layout-edit'

// #5382 — the exact tree `add_layout` saved on velo staging (verbatim JSON).
const ISSUE_5382_TREE = `{"renderer":"panes","root":{"type":"split","direction":"vertical","children":[
 {"type":"split","direction":"horizontal","defaultSize":8,"children":[
  {"type":"leaf","blockId":"bookings-locations","defaultSize":92},
  {"type":"leaf","blockId":"bookings-filters","defaultSize":8}]},
 {"type":"split","direction":"horizontal","defaultSize":92,"children":[
  {"type":"split","direction":"vertical","defaultSize":62,"children":[
   {"type":"leaf","blockId":"bookings-calendar-only","defaultSize":40,"config":{"view":"week"}},
   {"type":"leaf","blockId":"bookings-list","defaultSize":60}]},
  {"type":"split","direction":"vertical","defaultSize":38,"children":[
   {"type":"leaf","blockId":"bookings-map","defaultSize":45},
   {"type":"leaf","blockId":"bookings-create","defaultSize":55}]}]}]}}`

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
  // #5832: `buttons`, not `collapsed` — the seed reads a saved fold as a button.
  breakpoints: [{ minWidth: 720, buttons: [] }],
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
    seed.breakpoints![0]!.buttons!.push('bookings-list')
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

  // covers: T1
  it('E5 — #5382: the issue tree after the composer resize write-back (ref + applySizes) seeds as a plain copy', () => {
    const tree = JSON.parse(ISSUE_5382_TREE) as LayoutTree
    // Exactly what CroutonLayout does: a deep ref over the root, then applySizes on resize.
    const root = ref(tree.root)
    const written: LayoutTree = { ...tree, root: applySizes(root.value as LayoutNode, [1], [61.79, 38.21]) }

    let seed: LayoutTree | null = null
    expect(() => { seed = seedPaneLayout(written) }).not.toThrow()
    expect(seed).not.toBeNull()

    const ls = leaves(seed!.root)
    expect(ls.map(l => l.blockId)).toEqual([
      'bookings-locations', 'bookings-filters', 'bookings-calendar-only',
      'bookings-list', 'bookings-map', 'bookings-create',
    ])
    const cal = ls.find(l => l.blockId === 'bookings-calendar-only')!
    expect(cal.config).toEqual({ view: 'week' })
    expect(isReactive(cal.config)).toBe(false)
    expect(isProxy(cal.config)).toBe(false)

    ;(cal.config as Record<string, unknown>).view = 'month'
    const srcCal = leaves(written.root).find(l => l.blockId === 'bookings-calendar-only')!
    expect(srcCal.config).toEqual({ view: 'week' })
  })

  // covers: T12 (#5832)
  it('E7 — #5832: a saved fold seeds as a button at the same widths, with no `collapsed`', () => {
    const input = { ...original(), breakpoints: [{ minWidth: 0, collapsed: ['bookings-list'] }], foldedOpen: 'page' as const }
    const seed = seedPaneLayout(input)!
    expect(seed.breakpoints).toEqual([{ minWidth: 0, buttons: ['bookings-list'] }])
    expect('foldedOpen' in seed).toBe(false)
    expect(seed.sources).toEqual(original().sources)
    // Two seeds of the same saved fold are equal, so Done without a change writes nothing.
    expect(isSameLayout(seed, seedPaneLayout(input))).toBe(true)
    // The input is not touched.
    expect(input.breakpoints).toEqual([{ minWidth: 0, collapsed: ['bookings-list'] }])
  })

  // covers: T2
  it('E6 — a plain tree holding a reactive leaf config seeds without throwing', () => {
    const input: LayoutTree = {
      renderer: 'panes',
      root: {
        type: 'split',
        direction: 'horizontal',
        children: [
          { type: 'leaf', blockId: 'bookings-calendar-only', config: reactive({ view: 'week' }) },
          { type: 'leaf', blockId: 'bookings-list' },
        ],
      },
    }
    let seed: LayoutTree | null = null
    expect(() => { seed = seedPaneLayout(input) }).not.toThrow()
    const cal = leaves(seed!.root)[0]!
    expect(cal.config).toEqual({ view: 'week' })
    expect(isProxy(cal.config)).toBe(false)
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
