/**
 * #5795 T1–T3 — `resizeRow`: a drag in the page editor's row that folds a block into its
 * button, or opens it again, saves the same tree as « Bouton » / « Bloc » plus the widths that
 * are drawn, at the edit width only.
 *
 * T1 — the ticket's table: the « drawn » column (as percents of the row) + the states → the
 *      « saved » column.
 * T2 — a button (or a buttons-only sub-split) keeps its share, the panes' shares add up to the
 *      rest; other sizes and other leaves stay; two copies of one block stay apart.
 * T3 — through `useLayoutWidthEdit.onResize` (the page editor's real path): one pane id for
 *      every step of one drag; a later drag reuses the saved id.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isLeafButton, prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../layout-responsive'
import { getNode } from '../layout-edit'
import { memoPaneIds, pointsOf, resizeRow, rowAsDiffers, setShownAs } from '../layout-sizes'
import { useLayoutWidthEdit } from '../../composables/useLayoutWidthEdit'

const leaf = (blockId: string, defaultSize?: number, extra: Partial<LayoutLeaf> = {}): LayoutLeaf =>
  ({ type: 'leaf', blockId, ...(defaultSize != null ? { defaultSize } : {}), ...extra })
const row = (children: LayoutNode[], defaultSize?: number): LayoutSplit =>
  ({ type: 'split', direction: 'horizontal', children, ...(defaultSize != null ? { defaultSize } : {}) })
const col = (children: LayoutNode[]): LayoutSplit => ({ type: 'split', direction: 'vertical', children })
const tree = (root: LayoutNode): LayoutTree => ({ renderer: 'panes', root })

const at = (t: LayoutTree, w: number) => resolveLayoutAtWidth(prepareTiers(toEditorBands(t)), w)
/** The sizes of the split at `path`, drawn `w` wide, rounded to 0.1. */
const sizesAt = (t: LayoutTree, w: number, path: number[] = []) =>
  (getNode(at(t, w).root, path) as LayoutSplit).children.map(c => Math.round((c.defaultSize ?? NaN) * 10) / 10)
/** The child indexes of the split at `path` drawn as a button at `w`. */
const buttonsAt = (t: LayoutTree, w: number, path: number[] = []) => {
  const r = at(t, w)
  const b = new Set(r.buttons)
  const c = new Set(r.collapsed)
  return (getNode(r.root, path) as LayoutSplit).children.flatMap((k, i) => (k.type === 'leaf' && isLeafButton(k, b, c) ? [i] : []))
}

let n = 0
const ids = () => (key: string) => `id-${key}-${++n}`

describe('resizeRow — the ticket table (T1)', () => {
  const start = () => tree(row([leaf('a', 50), leaf('chart', 50)]))

  it('to 760: 72/28, still two blocks', () => {
    const out = resizeRow(start(), 1000, [], [72, 28], ['block', 'block'])
    expect(sizesAt(out, 1000)).toEqual([72, 28])
    expect(buttonsAt(out, 1000)).toEqual([])
  })

  it('on to 850: the chart is a button and keeps its share, 50/50', () => {
    const out = resizeRow(start(), 1000, [], [88.4, 11.6], ['block', 'button'])
    expect(sizesAt(out, 1000)).toEqual([50, 50])
    expect(buttonsAt(out, 1000)).toEqual([1])
  })

  it('from the button back to 700: 70/30, a block again', () => {
    const folded = resizeRow(start(), 1000, [], [88.4, 11.6], ['block', 'button'])
    const out = resizeRow(folded, 1000, [], [70, 30], ['block', 'block'])
    expect(sizesAt(out, 1000)).toEqual([70, 30])
    expect(buttonsAt(out, 1000)).toEqual([])
  })

  it('to 900 and back to 600 in one drag: 60/40 (every step counts from the tree at pointer-down)', () => {
    const base = start()
    const memo = memoPaneIds()
    resizeRow(base, 1000, [], [88.4, 11.6], ['block', 'button'], memo)
    const out = resizeRow(base, 1000, [], [60, 40], ['block', 'block'], memo)
    expect(sizesAt(out, 1000)).toEqual([60, 40])
    expect(buttonsAt(out, 1000)).toEqual([])
  })

  it('to the button, then « Bloc »: the width it had before the drag', () => {
    const before = tree(row([leaf('a', 60), leaf('chart', 40)]))
    const folded = resizeRow(before, 1000, [], [88.4, 11.6], ['block', 'button'])
    expect(sizesAt(folded, 1000)).toEqual([60, 40])
    const out = setShownAs(folded, [1], 1000, 'block')
    expect(sizesAt(out, 1000)).toEqual([60, 40])
    expect(buttonsAt(out, 1000)).toEqual([])
  })

  it('at 719, to the button: a button up to 719, a block above, a point at 719', () => {
    const out = resizeRow(start(), 719, [], [83.6, 16.4], ['block', 'button'])
    expect(pointsOf(out)).toEqual([719])
    expect(buttonsAt(out, 719)).toEqual([1])
    expect(buttonsAt(out, 500)).toEqual([1])
    expect(buttonsAt(out, 1000)).toEqual([])
    expect(sizesAt(out, 719)).toEqual([50, 50])
    expect(sizesAt(out, 1000)).toEqual([50, 50])
  })

  it('three blocks, the middle one folds: 41/40/19, the middle one a button', () => {
    const t = tree(row([leaf('a', 30), leaf('chart', 40), leaf('b', 30)]))
    const out = resizeRow(t, 1000, [], [59.7, 11.7, 27.8], ['block', 'button', 'block'])
    expect(sizesAt(out, 1000)).toEqual([40.9, 40, 19.1])
    expect(buttonsAt(out, 1000)).toEqual([1])
  })
})

describe('resizeRow — shares and what stays (T2)', () => {
  it('the button keeps its share; the panes add up to the rest', () => {
    const t = tree(row([leaf('a', 20), leaf('chart', 30), leaf('b', 50)]))
    const out = resizeRow(t, 1000, [], [60, 12, 28], ['block', 'button', 'block'])
    const s = sizesAt(out, 1000)
    expect(s[1]).toBe(30)
    expect(s[0]! + s[2]!).toBeCloseTo(70, 1)
    expect(s[0]! / s[2]!).toBeCloseTo(60 / 28, 1)
  })

  it('a buttons-only sub-split in the row keeps its share; it gets no state', () => {
    const sub = row([leaf('b', 50, { id: 'pb' }), leaf('c', 50, { id: 'pc' })], 30)
    const t: LayoutTree = { ...tree(row([leaf('a', 40), sub, leaf('d', 30)])), breakpoints: [{ minWidth: 0, buttons: ['pb', 'pc'] }] }
    const out = resizeRow(t, 1000, [], [50, 10, 40], ['block', undefined, 'block'])
    const s = sizesAt(out, 1000)
    expect(s[1]).toBe(30)
    expect(s[0]).toBeCloseTo(38.9, 1)
    expect(s[2]).toBeCloseTo(31.1, 1)
    expect(at(out, 1000).buttons.sort()).toEqual(['pb', 'pc'])
  })

  it('other sizes and other leaves stay as they were', () => {
    const t = tree(col([row([leaf('a', 50), leaf('chart', 50)]), row([leaf('x', 30), leaf('y', 70)])]))
    const out = resizeRow(t, 1000, [0], [88, 12], ['block', 'button'])
    expect(sizesAt(out, 1000, [])).toEqual(sizesAt(t, 1000, []))
    expect(sizesAt(out, 1000, [1])).toEqual([30, 70])
    expect(sizesAt(out, 1000, [0])).toEqual([50, 50])
    expect(buttonsAt(out, 1000, [0])).toEqual([1])
    expect(buttonsAt(out, 1000, [1])).toEqual([])
    const leaves = (getNode(out.root, [1]) as LayoutSplit).children
    expect(leaves.every(l => l.type === 'leaf' && !l.id)).toBe(true)
  })

  it('two copies of one block stay apart: only the dragged copy becomes a button', () => {
    const t = tree(row([leaf('chart', 50), leaf('chart', 50)]))
    const out = resizeRow(t, 1000, [], [88, 12], ['block', 'button'], ids())
    expect(buttonsAt(out, 1000)).toEqual([1])
    expect(at(out, 1000).buttons).not.toContain('chart')
  })

  it('rowAsDiffers: only a state that is not how the leaf is drawn counts', () => {
    const t = tree(row([leaf('a', 50), leaf('chart', 50)]))
    const r = at(t, 1000)
    expect(rowAsDiffers(r.root, ['block', 'block'], r)).toBe(false)
    expect(rowAsDiffers(r.root, ['block', 'button'], r)).toBe(true)
    expect(rowAsDiffers(r.root, [undefined, undefined], r)).toBe(false)
  })
})

describe('one pane id per drag, through useLayoutWidthEdit.onResize (T3)', () => {
  let scope: EffectScope | undefined
  beforeEach(() => {
    vi.stubGlobal('useT', () => ({ t: (k: string) => k }))
  })
  afterEach(() => {
    scope?.stop()
    vi.unstubAllGlobals()
  })

  function host(start: LayoutTree) {
    let model = start
    let lastEmitted: LayoutTree | null = null
    const emitted: LayoutTree[] = []
    scope = effectScope()
    const edit = scope.run(() => useLayoutWidthEdit({
      tree: () => ({ ...model }),
      shownWidth: () => 1000,
      editWidth: () => 1000,
      modelValue: () => model,
      lastEmitted: () => lastEmitted,
      update: (next) => {
        lastEmitted = next
        emitted.push(next)
      },
    }))!
    /** The host's v-model takes the last emit. */
    const feedBack = () => { model = emitted[emitted.length - 1]! }
    return { edit, emitted, feedBack }
  }
  const madeId = (t: LayoutTree) => ((t.root as LayoutSplit).children[1] as LayoutLeaf).id

  it('every step of one drag gives the folded block the same new id; a later drag reuses it', () => {
    const { edit, emitted, feedBack } = host(tree(row([leaf('a', 50), leaf('chart', 50)])))
    edit.startDrag()
    edit.onResize([], [88, 12], ['block', 'button'])
    edit.onResize([], [70, 30], ['block', 'block'])
    edit.onResize([], [89, 11], ['block', 'button'])
    expect(emitted).toHaveLength(3)
    const id = madeId(emitted[0]!)
    expect(id).toBeTruthy()
    expect(madeId(emitted[2]!)).toBe(id)
    expect(at(emitted[0]!, 1000).buttons).toEqual([id])
    expect(at(emitted[2]!, 1000).buttons).toEqual([id])
    // The middle step opened it again: no button, the shares as drawn.
    expect(at(emitted[1]!, 1000).buttons).toEqual([])
    expect(sizesAt(emitted[1]!, 1000)).toEqual([70, 30])
    edit.endDrag()
    feedBack()

    // A later drag: open it, then fold it again — the saved id, no new one.
    edit.startDrag()
    edit.onResize([], [70, 30], ['block', 'block'])
    edit.onResize([], [88, 12], ['block', 'button'])
    edit.endDrag()
    const last = emitted[emitted.length - 1]!
    expect(madeId(last)).toBe(id)
    expect(at(last, 1000).buttons).toEqual([id])
  })

  it('sizes and states as drawn save nothing; a state change at the shown sizes saves', () => {
    const { edit, emitted } = host(tree(row([leaf('a', 50), leaf('chart', 50)])))
    edit.onResize([], [50, 50], ['block', 'block'])
    expect(emitted).toHaveLength(0)
    edit.onResize([], [50, 50], ['block', 'button'])
    expect(emitted).toHaveLength(1)
  })
})
