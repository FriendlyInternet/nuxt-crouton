/**
 * #5878 T1 — the rows of a stacked row in a fixed-height box, as text.
 *
 *  - `stackedRowTracks`: a button group is `auto`, a `hug` pane `minmax(0, max-content)`, a
 *    `fill` pane `minmax(100/(n+1)%, 1fr)` next to a `hug` one (n = shown panes, buttons not
 *    counted), else `minmax(0, 1fr)`.
 *  - `stackedButtonCss` on a real band plan (`planLayoutTiers`): a rule at a band WITHOUT a
 *    button too (the nowrap column, no grid), the `-h` rule written after `-p`, and two bands
 *    with different buttons get different `grid-template-rows`.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { planLayoutTiers, splitStackAt, stackedButtonCss, stackedRowTracks } from '../layout-responsive'
import { deriveSizing } from '../layout-viability'

const HUG = { width: 'fill', height: 'hug' } as const
const FILL = { width: 'fill', height: 'fill' } as const
const registry: CroutonLayoutBlockRegistry = {
  locations: { id: 'locations', name: 'Locations', description: '', icon: '', component: 'X', minWidth: 220, minHeight: 100, sizing: HUG },
  chart: { id: 'chart', name: 'Chart', description: '', icon: '', component: 'X', minWidth: 280, minHeight: 100, sizing: HUG },
  list: { id: 'list', name: 'List', description: '', icon: '', component: 'X', minWidth: 220, minHeight: 240, sizing: FILL },
}
const leaf = (id: string, blockId = id): LayoutLeaf => ({ type: 'leaf', id, blockId })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const isHug = (n: LayoutNode) => deriveSizing(n, registry).height === 'hug'

function css(tree: LayoutTree): string {
  const plan = planLayoutTiers(tree)
  return stackedButtonCss('cl1', plan, (s, t) => splitStackAt(s, plan.collapsed[t] ?? [], registry), isHug)
}
/** The grid rows written for the root split, in band order. */
const rowsIn = (text: string) => [...text.matchAll(/\.t-cl1-r\{display:grid!important;grid-template-columns:minmax\(0,1fr\)!important;grid-template-rows:([^!]+)!important/g)].map(m => m[1])

describe('stackedRowTracks (#5878)', () => {
  it('a button group is auto, a hug pane its content', () => {
    expect(stackedRowTracks(['hug', 'button'])).toBe('minmax(0, max-content) auto')
  })
  it('three panes, one hug: each fill pane keeps at least 100/(3+1) = 25 % of the box', () => {
    expect(stackedRowTracks(['hug', 'fill', 'button', 'fill'])).toBe('minmax(0, max-content) minmax(25%, 1fr) auto minmax(25%, 1fr)')
  })
  it('two panes, one hug: 33.3333 % (rounded to 4 decimals)', () => {
    expect(stackedRowTracks(['hug', 'fill'])).toBe('minmax(0, max-content) minmax(33.3333%, 1fr)')
  })
  it('no hug pane: the fill panes share the box as today', () => {
    expect(stackedRowTracks(['fill', 'button', 'fill'])).toBe('minmax(0, 1fr) auto minmax(0, 1fr)')
  })
  it('nothing shown: none', () => {
    expect(stackedRowTracks([])).toBe('none')
  })
})

describe('stackedButtonCss writes the stacked rule at every band (#5878)', () => {
  it('a row without any button: a nowrap column, no grid, the -h rule after -p', () => {
    const text = css({ renderer: 'panes', root: row(leaf('locations'), leaf('list')) })
    expect(text).toContain('.t-cl1-r{flex-direction:column!important;flex-wrap:nowrap!important}')
    expect(text).toContain('.t-cl1-r-p{flex:1 0 auto!important;max-height:100%!important}')
    expect(text).not.toContain('display:grid')
    const p = text.indexOf('.t-cl1-r-p{')
    const h = text.indexOf('.t-cl1-r-h{flex:0 0 auto!important}')
    expect(h, '-h written').toBeGreaterThan(-1)
    expect(h, '-h after -p').toBeGreaterThan(p)
  })

  it('a band with a button: a one-column grid with the hug / button rows', () => {
    const text = css({
      renderer: 'panes',
      exactBreakpoints: true,
      root: row(leaf('locations'), leaf('chart')),
      breakpoints: [{ minWidth: 0, buttons: ['chart'] }],
    })
    expect(rowsIn(text)).toEqual(['minmax(0, max-content) auto'])
    expect(text).toContain('align-content:start!important')
    expect(text).toContain('.t-cl1-r-p{min-height:0!important;max-height:none!important}')
  })

  it('two bands with different buttons: different rows, and the band without one gets the column', () => {
    const text = css({
      renderer: 'panes',
      exactBreakpoints: true,
      root: row(leaf('locations'), leaf('list'), leaf('chart')),
      breakpoints: [
        { minWidth: 0, buttons: ['chart', 'list'] },
        { minWidth: 400, buttons: ['chart'] },
        { minWidth: 600, buttons: [] },
      ],
    })
    // Band 0: locations, then one button group for list + chart. Band 400: locations, list
    // (a fill next to a hug: 100/(2+1) %), the chart's button.
    expect(rowsIn(text)).toEqual(['minmax(0, max-content) auto', 'minmax(0, max-content) minmax(33.3333%, 1fr) auto'])
    // Band 600 (no button): the part-2 column, inside its own band query.
    expect(text).toMatch(/@container cl1 \(min-width: 600px\)\{@container \(not \(min-width: \d+px\)\)\{\.t-cl1-r\{flex-direction:column!important/)
  })
})
