/**
 * Size bands (#5576): a published layout marked `exactBreakpoints` changes at exactly
 * its saved widths; an unmarked one keeps the four tiers (0/480/720/960).
 *
 * T1 `layoutBands` / `bandAt` / `prepareTiers` merging · T2 `planLayoutTiers` on the
 * marked 40/60 → 50/50 @561 → 60/40 @851 tree · T3 `layoutBandCss` (one band per width,
 * no characters the server would escape, every class carries the id).
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { bandAt, hideClasses, layoutBandCss, layoutBands, planLayoutTiers, prepareTiers } from '../layout-responsive'

const leaf = (id: string, blockId: string, defaultSize: number): LayoutLeaf => ({ type: 'leaf', id, blockId, defaultSize })
const row = (a: number, b: number): LayoutSplit => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('list', 'collection-list', a), leaf('stats', 'stats', b)],
})

/** The ticket's T3 tree: 40/60 with `stats` folded at 0, 50/50 from 561, 60/40 from 851. */
const MARKED: LayoutTree = {
  renderer: 'panes',
  exactBreakpoints: true,
  root: row(40, 60),
  breakpoints: [
    { minWidth: 0, collapsed: ['stats'] },
    { minWidth: 561, collapsed: [], root: row(50, 50) },
    { minWidth: 851, root: row(60, 40) },
  ],
}

describe('layoutBands / bandAt (T1)', () => {
  it('unmarked: always the four tiers, whatever was authored', () => {
    const tree: LayoutTree = { renderer: 'panes', root: row(50, 50), breakpoints: [{ minWidth: 375 }, { minWidth: 812 }, { minWidth: 1280 }] }
    expect(layoutBands(tree)).toEqual([0, 480, 720, 960])
    expect(layoutBands({ renderer: 'panes', root: row(50, 50) })).toEqual([0, 480, 720, 960])
  })

  it('marked: 0 plus each distinct rounded width', () => {
    expect(layoutBands(MARKED)).toEqual([0, 561, 851])
    expect(layoutBands({ ...MARKED, breakpoints: [{ minWidth: 851 }, { minWidth: 560.6 }, { minWidth: 0.4 }] })).toEqual([0, 561, 851])
  })

  it('marked with no breakpoints: one band', () => {
    expect(layoutBands({ renderer: 'panes', exactBreakpoints: true, root: row(50, 50) })).toEqual([0])
  })

  it('two checkpoints on one width merge field by field (prepareTiers)', () => {
    const tree: LayoutTree = {
      ...MARKED,
      breakpoints: [{ minWidth: 561, collapsed: ['stats'] }, { minWidth: 561, variants: { stats: 'compact' } }],
    }
    const bps = prepareTiers(tree).breakpoints!
    expect(bps).toHaveLength(1)
    expect(bps[0]).toEqual({ minWidth: 561, collapsed: ['stats'], variants: { stats: 'compact' } })
  })

  it('bandAt: the largest edge at or below the width (a half pixel is the smaller band)', () => {
    const bands = [0, 561, 851]
    expect(bandAt(bands, 560.5)).toBe(0)
    expect(bandAt(bands, 561)).toBe(561)
    expect(bandAt(bands, 850.5)).toBe(561)
    expect(bandAt(bands, 851)).toBe(851)
    expect(bandAt(bands, 5000)).toBe(851)
  })
})

describe('planLayoutTiers on a marked tree (T2)', () => {
  it('draws exactly at 0, 561 and 851', () => {
    const plan = planLayoutTiers(MARKED)
    expect(plan.tiers).toEqual([0, 561, 851])
    expect(plan.sizes.get('')).toEqual({ 0: [40, 60], 561: [50, 50], 851: [60, 40] })
    expect(plan.collapsed).toEqual({ 0: ['stats'], 561: [], 851: [] })
    expect(plan.folds).toHaveLength(1)
    expect(plan.folds[0]!.leaf.id).toBe('stats')
    expect(plan.folds[0]!.tiers).toEqual([0])
    expect(plan.ignoredShapeTiers).toEqual([])
  })

  it('the same tree without the mark keeps the four tiers (561 → 480, 851 → 720)', () => {
    const { exactBreakpoints: _drop, ...unmarked } = MARKED
    const plan = planLayoutTiers(unmarked)
    expect(plan.tiers).toEqual([0, 480, 720, 960])
    expect(plan.sizes.get('')).toEqual({ 0: [40, 60], 480: [50, 50], 720: [60, 40], 960: [60, 40] })
  })
})

/** Parse one `@container` block's query into `[min, maxExclusive)`. */
function boundsOf(query: string): [number, number] {
  const min = /(?:^|and )\(min-width: (\d+)px\)/.exec(query.replace(/\(not \(min-width: \d+px\)\)/, ''))
  const max = /\(not \(min-width: (\d+)px\)\)/.exec(query)
  return [min ? Number(min[1]) : 0, max ? Number(max[1]) : Infinity]
}

describe('layoutBandCss (T3)', () => {
  const css = layoutBandCss('clx', [0, 561, 851])
  const queries = [...css.matchAll(/@container clx ([^{]+)\{/g)].map(m => m[1]!.trim())

  it('one container query per band', () => {
    expect(queries).toHaveLength(3)
  })

  it('every width (integers 0–1200 plus 560.5 and 850.5) is in exactly one band', () => {
    const bounds = queries.map(boundsOf)
    const widths = [...Array.from({ length: 1201 }, (_, i) => i), 560.5, 850.5]
    for (const w of widths) {
      const hits = bounds.filter(([lo, hi]) => w >= lo && w < hi)
      expect(hits, `width ${w}`).toHaveLength(1)
    }
    // A half pixel belongs to the smaller band.
    expect(bounds.findIndex(([lo, hi]) => 850.5 >= lo && 850.5 < hi)).toBe(1)
    expect(bounds.findIndex(([lo, hi]) => 560.5 >= lo && 560.5 < hi)).toBe(0)
  })

  it('each band points the classes at its own vars', () => {
    const blocks = css.split('@container ').filter(Boolean)
    blocks.forEach((b, i) => {
      const a = [0, 561, 851][i]!
      expect(b).toContain(`.g-clx{flex-grow:var(--g-${a})}`)
      expect(b).toContain(`.k-clx{--stack-at:var(--s-${a})}`)
      expect(b).toContain(`.r-clx{grid-template-rows:var(--r-${a})}`)
      expect(b).toContain(`.h-clx-${a}{display:none}`)
    })
  })

  it('has no character the server would escape', () => {
    expect(css).not.toMatch(/[<>&"']/)
  })

  it('every class name contains the id', () => {
    const classes = [...css.matchAll(/\.([A-Za-z0-9-]+)\{/g)].map(m => m[1]!)
    expect(classes.length).toBe(12)
    for (const c of classes) expect(c).toContain('clx')
  })

  it('one band: bare rules, no container query', () => {
    const one = layoutBandCss('clx', [0])
    expect(one).not.toContain('@container')
    expect(one).toContain('.g-clx{flex-grow:var(--g-0)}')
  })

  it('hideClasses: id-scoped, ascending, de-duplicated', () => {
    expect(hideClasses('clx', [851, 0, 0])).toBe('h-clx-0 h-clx-851')
    expect(hideClasses('clx', [])).toBe('')
  })
})
