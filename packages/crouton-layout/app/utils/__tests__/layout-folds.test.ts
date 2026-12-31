/**
 * #5832 — on pages a saved fold is read as a button at the same widths (`foldsToButtons`).
 *
 * T1: it converts — a block is a button exactly where it was folded or a button before
 *     (named cases + a seeded random comparison), and converting twice is a no-op.
 * T2: it leaves things alone — same object when there is no fold, same value for shapes
 *     it cannot read safely; with a fold, `foldedOpen` / `collapseStyle` go and nothing else.
 */
import { describe, it, expect } from 'vitest'
import type { LayoutBreakpoint, LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { foldsToButtons } from '../layout-folds'
import { isLeafButton, isLeafCollapsed, prepareTiers, resolveLayoutAtWidth } from '../layout-responsive'

const leaf = (blockId: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId, ...extra })
const row = (...children: LayoutNode[]): LayoutNode => ({ type: 'split', direction: 'horizontal', children })
const tree = (root: LayoutNode, breakpoints?: LayoutBreakpoint[], extra: Partial<LayoutTree> = {}): LayoutTree =>
  ({ renderer: 'panes', root, ...(breakpoints ? { breakpoints } : {}), ...extra })

/** Every leaf of the drawn root, in order. */
function leavesOf(n: LayoutNode): LayoutLeaf[] {
  if (n.type === 'leaf') return [n]
  if (n.type === 'nested') return leavesOf(n.layout.root)
  return n.children.flatMap(leavesOf)
}
/** Per leaf at width `w`, as the published page draws it: 'fold', 'button' or 'block'. */
function shownAt(t: LayoutTree, w: number): string[] {
  const r = resolveLayoutAtWidth(prepareTiers(t), w)
  const c = new Set(r.collapsed)
  const b = new Set(r.buttons)
  return leavesOf(r.root).map(l => (isLeafCollapsed(l, c) ? 'fold' : isLeafButton(l, b, c) ? 'button' : 'block'))
}
/** Folded or a button counts as "away"; a block is a block. */
const asAway = (shown: string[]) => shown.map(s => (s === 'block' ? 'block' : 'button'))
const awayAt = (t: LayoutTree, w: number) => asAway(shownAt(t, w))
/** The labels of the checks that failed (`[failed, label]` pairs). */
const failed = (checks: [boolean, string][]) => checks.filter(([bad]) => bad).map(([, label]) => label)

const WIDTHS = [0, 200, 400, 479, 480, 600, 719, 720, 850, 959, 960, 1400]

/** A deterministic 0..1 generator (LCG), so the random check is the same every run. */
function seededRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    return s / 0x7fffffff
  }
}
const RANDOM_IDS = ['a', 'x', 'p1'] as const
const RANDOM_MINS = [0, 300, 480, 600, 720, 812, 960, 1100]
const maybe = <T extends object>(rand: () => number, p: number, value: () => T): T | object => (rand() < p ? value() : {})

/** A random tree (two copies of `a`, one with pane id `p1`) with at least one breakpoint defining `collapsed`. */
function randomFoldTree(rand: () => number): LayoutTree {
  const subset = () => RANDOM_IDS.filter(() => rand() < 0.4)
  const root = row(leaf('a'), leaf('x'), leaf('a', { id: 'p1' }), ...(rand() < 0.5 ? [leaf('x')] : []))
  const count = 1 + Math.floor(rand() * 4)
  const mins = [...new Set(Array.from({ length: count }, () => RANDOM_MINS[Math.floor(rand() * RANDOM_MINS.length)]!))]
  const bps: LayoutBreakpoint[] = mins.map(minWidth => ({
    minWidth,
    ...maybe(rand, 0.6, () => ({ collapsed: subset() })),
    ...maybe(rand, 0.5, () => ({ buttons: subset() })),
  }))
  if (!bps.some(b => b.collapsed)) bps[0]!.collapsed = subset()
  return tree(root, bps, maybe(rand, 0.5, () => ({ exactBreakpoints: true as const })))
}

/** Every way one converted layout is wrong, labelled; [] when it is right. Four checks (#6056). */
function differences(before: LayoutTree, after: LayoutTree): string[] {
  return [
    ...failed([[after === before, 'new object: the result is the input itself']]),
    ...WIDTHS.flatMap(w => differencesAt(before, after, w)),
    ...failed([[foldsToButtons(after) !== after, 'converting twice: a second conversion made a new object']]),
  ]
}
/** At width `w`: a fold left in place, or a leaf away (fold/button) differently than before. */
function differencesAt(before: LayoutTree, after: LayoutTree, w: number): string[] {
  const shown = shownAt(after, w)
  const now = asAway(shown).join(',')
  const was = awayAt(before, w).join(',')
  // `awayAt` counts a fold as away, so a fold left in place needs its own check.
  return failed([
    [shown.includes('fold'), `fold left @${w}: ${shown.join(',')}`],
    [now !== was, `away @${w}: ${now} ≠ before ${was}`],
  ])
}

describe('foldsToButtons (#5832 T1) — a fold becomes a button at the same widths', () => {
  it('a fold at 0 and [] at 480 → a button up to 479 only, and no fold anywhere', () => {
    const t = tree(row(leaf('a'), leaf('x')), [{ minWidth: 0, collapsed: ['x'] }, { minWidth: 480, collapsed: [] }])
    const out = foldsToButtons(t)
    expect(out.breakpoints).toEqual([{ minWidth: 0, buttons: ['x'] }, { minWidth: 480, buttons: [] }])
    expect(shownAt(out, 479)).toEqual(['block', 'button'])
    expect(shownAt(out, 480)).toEqual(['block', 'block'])
    for (const w of WIDTHS) expect(shownAt(out, w)).not.toContain('fold')
  })

  it('a fold and a button at different widths', () => {
    const t = tree(row(leaf('a'), leaf('x')), [{ minWidth: 0, collapsed: ['x'] }, { minWidth: 720, collapsed: [], buttons: ['a'] }])
    const out = foldsToButtons(t)
    expect(out.breakpoints).toEqual([{ minWidth: 0, buttons: ['x'] }, { minWidth: 720, buttons: ['a'] }])
    expect(shownAt(out, 500)).toEqual(['block', 'button'])
    expect(shownAt(out, 800)).toEqual(['button', 'block'])
  })

  it('`buttons: []` above a fold that still counts keeps the block a button there', () => {
    const t = tree(row(leaf('a'), leaf('x')), [{ minWidth: 0, collapsed: ['x'] }, { minWidth: 480, buttons: [] }])
    const out = foldsToButtons(t)
    expect(out.breakpoints).toEqual([{ minWidth: 0, buttons: ['x'] }, { minWidth: 480, buttons: ['x'] }])
    expect(shownAt(out, 600)).toEqual(['block', 'button'])
  })

  it('two copies of a block, one named by its pane id: only that copy becomes a button', () => {
    const t = tree(row(leaf('a'), leaf('a', { id: 'p1' })), [{ minWidth: 0, collapsed: ['p1'] }], { exactBreakpoints: true })
    const out = foldsToButtons(t)
    expect(out.breakpoints).toEqual([{ minWidth: 0, buttons: ['p1'] }])
    expect(out.exactBreakpoints).toBe(true)
    expect(shownAt(out, 300)).toEqual(['block', 'button'])
  })

  it('a tree without the exact mark keeps its floored widths: a fold at 812 is a button from 720 up', () => {
    const t = tree(row(leaf('a'), leaf('x')), [{ minWidth: 812, collapsed: ['x'] }])
    const out = foldsToButtons(t)
    expect(out.exactBreakpoints).toBeUndefined()
    expect(out.breakpoints).toEqual([{ minWidth: 812, buttons: ['x'] }])
    expect(shownAt(out, 719)).toEqual(['block', 'block'])
    expect(shownAt(out, 720)).toEqual(['block', 'button'])
  })

  it('converting twice gives the same object', () => {
    const out = foldsToButtons(tree(row(leaf('a'), leaf('x')), [{ minWidth: 0, collapsed: ['x'] }]))
    expect(foldsToButtons(out)).toBe(out)
  })

  it('random layouts (fixed seed): a leaf is a button after exactly where it was folded or a button before', () => {
    // 300, not 2000: the generator repeats itself (961 of 2000 distinct, 299 of the first 300) and
    // every planted conversion mistake shows up many times in the first 300 (#6056).
    const LAYOUTS = 300
    const rand = seededRandom(5832)
    let compared = 0
    for (let n = 0; n < LAYOUTS; n++) {
      const before = randomFoldTree(rand)
      const after = foldsToButtons(before)
      const diffs = differences(before, after)
      expect(diffs, JSON.stringify(before)).toEqual([])
      compared += WIDTHS.length
    }
    expect(compared).toBe(LAYOUTS * WIDTHS.length)
  })
})

describe('foldsToButtons (#5832 T2) — what it leaves alone', () => {
  it('no `collapsed` anywhere → the same object, also with only `buttons`', () => {
    const plain = tree(row(leaf('a'), leaf('x')))
    expect(foldsToButtons(plain)).toBe(plain)
    const withButtons = tree(row(leaf('a'), leaf('x')), [{ minWidth: 0, buttons: ['x'] }])
    expect(foldsToButtons(withButtons)).toBe(withButtons)
  })

  it('`foldedOpen: page` and a `collapseStyle` without any `collapsed` → the same object, both kept', () => {
    const t = tree(row(leaf('a'), leaf('x')), [{ minWidth: 480, collapseStyle: 'crt-power-down' }], { foldedOpen: 'page' })
    const out = foldsToButtons(t)
    expect(out).toBe(t)
    expect(out.foldedOpen).toBe('page')
    expect(out.breakpoints![0]!.collapseStyle).toBe('crt-power-down')
  })

  it.each([
    ['a null entry', null],
    ['an empty entry', {}],
    ['a string minWidth', { minWidth: '480' }],
  ])('%s next to a breakpoint with `collapsed` → the same value, no throw', (_name, bad) => {
    const raw = { renderer: 'panes', root: row(leaf('a'), leaf('x')), breakpoints: [{ minWidth: 0, collapsed: ['x'] }, bad] }
    expect(() => foldsToButtons(raw)).not.toThrow()
    expect(foldsToButtons(raw)).toBe(raw)
  })

  it('null, a non-object, no `root`, `breakpoints` not a list → the same value', () => {
    expect(foldsToButtons(null)).toBe(null)
    expect(foldsToButtons('layout')).toBe('layout')
    const noRoot = { breakpoints: [] }
    expect(foldsToButtons(noRoot)).toBe(noRoot)
    const noRootFold = { breakpoints: [{ minWidth: 0, collapsed: ['x'] }] }
    expect(foldsToButtons(noRootFold)).toBe(noRootFold)
    const notList = { renderer: 'panes', root: leaf('a'), breakpoints: { minWidth: 0, collapsed: ['a'] } }
    expect(foldsToButtons(notList)).toBe(notList)
  })

  it('with a fold: `foldedOpen` and `collapseStyle` go; sources, variants, ids, a bp root and leaf `collapse` stay', () => {
    const root = row(leaf('a', { id: 'pa', collapse: { edge: 'left', affordance: 'tab' } }), leaf('x', { defaultSize: 30 }))
    const bpRoot = row(leaf('a', { id: 'pa', defaultSize: 60 }), leaf('x', { defaultSize: 40 }))
    const t = tree(root, [
      { minWidth: 0, collapsed: ['x'], collapseStyle: 'crt-power-down', variants: { a: 'cards' }, label: 'Phone' },
      { minWidth: 720, root: bpRoot, collapseStyle: 'crt-power-down' },
    ], { foldedOpen: 'page', sources: { bookings: { options: { mine: true } } }, exactBreakpoints: true })
    const out = foldsToButtons(t)
    expect(out).toEqual({
      renderer: 'panes',
      root,
      exactBreakpoints: true,
      sources: t.sources,
      breakpoints: [
        { minWidth: 0, buttons: ['x'], variants: { a: 'cards' }, label: 'Phone' },
        { minWidth: 720, root: bpRoot },
      ],
    })
    expect('foldedOpen' in out).toBe(false)
    expect(out.root).toBe(root)
  })
})
