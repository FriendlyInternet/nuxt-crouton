/**
 * #5642 — `useLayoutWidthEdit` on its own, with a host like the page editor's (#5628):
 * its `tree` builds a NEW object on every read, it records what it last emitted inside
 * `update`, and its v-model hands the emit back as a reactive proxy.
 *
 * `import.meta.client` is undefined here, so the 600 ms start window is already over;
 * tests of the 400 ms window spy on `Date.now`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, reactive, ref, type EffectScope } from 'vue'
import type { LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { isShownSizes, useLayoutWidthEdit } from '../useLayoutWidthEdit'
import { prepareTiers, resolveLayoutAtWidth } from '../../utils/layout-responsive'
import { editAtWidth, pointsOf } from '../../utils/layout-sizes'
import { applySizes } from '../../utils/layout-edit'
import en from '../../../i18n/locales/en.json'

type Messages = Record<string, unknown>
const lookup = (messages: Messages, key: string): string | undefined => {
  const v = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Messages)[k] : undefined), messages)
  return typeof v === 'string' ? v : undefined
}

beforeEach(() => {
  vi.stubGlobal('useT', () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      lookup(en, key)?.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? '')) ?? `[${key}]`,
  }))
})
afterEach(() => {
  scope?.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const leaf = (id: string, extra: Partial<LayoutLeaf> = {}): LayoutLeaf => ({ type: 'leaf', blockId: id, ...extra })
const pair = (sizes: [number, number]): LayoutNode => ({
  type: 'split',
  direction: 'horizontal',
  children: [leaf('a', { defaultSize: sizes[0] }), leaf('b', { defaultSize: sizes[1] })],
})
/** Narrow and Medium 40/60, Wide 50/50, Extra wide 60/40 — points at 719 and 959. */
const base: LayoutTree = {
  renderer: 'panes',
  root: pair([60, 40]),
  breakpoints: [{ minWidth: 0, root: pair([40, 60]) }, { minWidth: 720, root: pair([50, 50]) }, { minWidth: 960, root: pair([60, 40]) }],
}
const dragTo = (tree: LayoutTree, w: number, sizes: number[]) =>
  editAtWidth(tree, w, v => ({ ...v, root: applySizes(v.root, [], sizes) }))
const widthsAt = (tree: LayoutTree, t: number) =>
  ((resolveLayoutAtWidth(prepareTiers(tree), t).root as { children: LayoutLeaf[] }).children).map(c => c.defaultSize)

let scope: EffectScope | undefined

/** A host at `width` whose `tree` is a new object on every read. */
function host(start: LayoutTree = base, width = 800) {
  const model = ref<LayoutTree>(start)
  const shown = ref(width)
  const emitted: LayoutTree[] = []
  let lastEmitted: LayoutTree | null = null
  scope = effectScope()
  const edit = scope.run(() => useLayoutWidthEdit({
    tree: () => ({ ...model.value }),
    shownWidth: () => shown.value,
    editWidth: () => shown.value,
    modelValue: () => model.value,
    lastEmitted: () => lastEmitted,
    update: (next) => {
      lastEmitted = next
      emitted.push(next)
    },
  }))!
  const last = () => emitted[emitted.length - 1]
  /** Feed the last emit back through the v-model, as a reactive proxy like a parent's. */
  async function feedBack() {
    model.value = reactive(last()!) as LayoutTree
    await nextTick()
  }
  /** One splitter step, fed back. */
  async function step(s: number) {
    edit.onResize([], [s, 100 - s])
    await feedBack()
  }
  return { edit, model, shown, emitted, last, feedBack, step }
}

describe('useLayoutWidthEdit (#5642) — one drag is one edit with a composed tree', () => {
  it('(T1) a host whose tree is new on every read still keeps one drag as one edit', async () => {
    const h = host()
    h.edit.startDrag()
    await h.step(49)
    await h.step(48)
    const out = h.last()!
    expect(out).toEqual(dragTo(base, 800, [48, 52]))
    expect(widthsAt(out, 719)).toEqual([40, 60])
    expect(widthsAt(out, 0)).toEqual([40, 60])
    expect(widthsAt(out, 720)).toEqual([48, 52])
  })

  it('(T1b) a slow drag 49 → 30 leaves 719 and narrower at 40/60', async () => {
    const h = host()
    h.edit.startDrag()
    for (let s = 49; s >= 30; s--) await h.step(s)
    const out = h.last()!
    expect(widthsAt(out, 720)).toEqual([30, 70])
    expect(widthsAt(out, 719)).toEqual([40, 60])
  })
})

describe('useLayoutWidthEdit (#5642) — what ends a drag', () => {
  it('(T2) a modelValue from outside ends the drag: the next step counts from the new tree', async () => {
    const h = host()
    h.edit.startDrag()
    await h.step(49)
    // Narrow 30/70 now — not our last emit.
    const outside: LayoutTree = { ...base, breakpoints: [{ minWidth: 0, root: pair([30, 70]) }, { minWidth: 720, root: pair([50, 50]) }, { minWidth: 960, root: pair([60, 40]) }] }
    h.model.value = outside
    await nextTick()
    h.edit.onResize([], [48, 52])
    const out = h.last()!
    expect(out).toEqual(dragTo(outside, 800, [48, 52]))
    expect(widthsAt(out, 719)).toEqual([30, 70])
  })

  it('(T2) our own emit fed back (a reactive proxy) does NOT end the drag', async () => {
    const h = host()
    h.edit.startDrag()
    for (let s = 49; s >= 40; s--) await h.step(s)
    await h.step(39)
    // Still counting from pointer-down: 719 stays 40/60 although the drag passed 40/60.
    expect(widthsAt(h.last()!, 719)).toEqual([40, 60])
  })

  it('(T2) a window pointerup ends the drag: the next step counts from the current tree', async () => {
    const h = host()
    h.edit.startDrag()
    for (let s = 49; s >= 40; s--) await h.step(s)
    window.dispatchEvent(new Event('pointerup'))
    const current = h.model.value
    await h.step(39)
    expect(h.last()).toEqual(dragTo(current, 800, [39, 61]))
  })

  it('(T2) pointercancel ends the drag too', async () => {
    const h = host()
    h.edit.startDrag()
    for (let s = 49; s >= 40; s--) await h.step(s)
    window.dispatchEvent(new Event('pointercancel'))
    const current = h.model.value
    await h.step(39)
    expect(h.last()).toEqual(dragTo(current, 800, [39, 61]))
  })
})

describe('useLayoutWidthEdit (#5642) — the reflow windows and the 0.1 check', () => {
  const T0 = 5_000_000
  const at = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(ms)

  it('(T3) a shown-width change opens a 400 ms window; 401 ms later a resize emits', async () => {
    at(T0)
    const h = host()
    h.shown.value = 810
    await nextTick()
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(0)
    at(T0 + 401)
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(1)
  })

  it('(T3) removing a point opens the window', async () => {
    at(T0)
    const h = host(base, 719)
    h.edit.removePointHere()
    expect(h.emitted).toHaveLength(1)
    expect(pointsOf(h.last()!)).toEqual([959])
    await h.feedBack()
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(1)
    at(T0 + 401)
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(2)
  })

  it('(T3) moving a point returns the new point and opens the window; the same value returns null and emits nothing', async () => {
    at(T0)
    const h = host(base, 719)
    expect(h.edit.movePointTo(719)).toBeNull()
    expect(h.emitted).toHaveLength(0)
    expect(h.edit.movePointTo(700)).toBe(700)
    expect(h.emitted).toHaveLength(1)
    expect(pointsOf(h.last()!)).toEqual([700, 959])
    await h.feedBack()
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(1)
    at(T0 + 401)
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(2)
  })

  it('(T3) sizes equal to the ones shown emit nothing', () => {
    const h = host()
    h.edit.onResize([], [50, 50])
    h.edit.onResize([], [50.05, 49.95])
    expect(h.emitted).toHaveLength(0)
    h.edit.onResize([], [45, 55])
    expect(h.emitted).toHaveLength(1)
  })

  it('(T3) isShownSizes: only a split with the same count and sizes within 0.1; missing sizes count as an even share', () => {
    expect(isShownSizes(pair([50, 50]), [50.05, 49.95])).toBe(true)
    expect(isShownSizes(pair([50, 50]), [50.2, 49.8])).toBe(false)
    expect(isShownSizes(pair([50, 50]), [50, 25, 25])).toBe(false)
    expect(isShownSizes(leaf('a'), [100])).toBe(false)
    expect(isShownSizes(null, [50, 50])).toBe(false)
    const even: LayoutNode = { type: 'split', direction: 'horizontal', children: [leaf('a'), leaf('b')] }
    expect(isShownSizes(even, [50, 50])).toBe(true)
  })

  it('the panel text on a point with a smaller point below it counts from that point', () => {
    const h = host(base, 959)
    expect(h.edit.panelText.value).toBe(en.layout.editor.countsFromTo.replace('{from}', '720').replace('{width}', '959'))
    const off = host(base, 800)
    expect(off.edit.panelText.value).toBe(en.layout.editor.makePoint.replace('{width}', '800'))
    const flat = host({ renderer: 'panes', root: pair([50, 50]) }, 1200)
    expect(flat.edit.panelText.value).toBe(en.layout.editor.baseEverywhere)
  })

  it('points, the point here, the green range and the panel text follow the edit width', async () => {
    const h = host(base, 719)
    expect(h.edit.points.value).toEqual([719, 959])
    expect(h.edit.pointHere.value).toBe(719)
    expect(h.edit.range.value).toEqual({ from: 320, to: 719 })
    expect(h.edit.panelText.value).toBe(en.layout.editor.countsTo.replace('{width}', '719'))
    h.shown.value = 1200
    await nextTick()
    expect(h.edit.pointHere.value).toBeNull()
    expect(h.edit.range.value).toEqual({ from: 960, to: 1600 })
    expect(h.edit.panelText.value).toBe(en.layout.editor.baseAbove.replace('{width}', '959'))
  })
})
