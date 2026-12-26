/**
 * useLayoutWidthEdit (#5642) — the width-editing rules of the layout editor, shared by the
 * full-screen editor (`CroutonLayoutBreakpointAuthor`) and the page editor (#5628):
 *
 *  - the breakpoint points (`pointsOf`), the point the edit width is on, the green range
 *    where a change counts, and the one-line panel text;
 *  - editing at a width (`editAtWidth`), a splitter resize (`onResize`, with an optional
 *    state per child that folds a block into its button or opens it, `resizeRow`, #5795),
 *    moving and removing a point;
 *  - one drag is one edit (#5575): every splitter step during a press counts from the
 *    tree as it was at pointer-down, until pointer up/cancel, a shown-width change, a
 *    move/remove, or an outside `modelValue` — one that is not the object the host last
 *    emitted (`toRaw` on both; never a composed tree); a pane id made during a drag is the
 *    same in every step of it (`memoPaneIds`);
 *  - the windows in which the splitter's reflow authors nothing: 600 ms at the start, and
 *    400 ms after every shown-width change, move, remove or fold (`ignoreReflow`).
 *
 * Pure `layout-sizes` transforms; the host owns the v-model and records what it emits.
 */
import { computed, toRaw, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import type { LayoutTree, LayoutCollapseStyle, LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import { prepareTiers, resolveLayoutAtWidth, toEditorBands } from '../utils/layout-responsive'
import { applySizes, getNode, type NodePath } from '../utils/layout-edit'
import { editAtWidth, memoPaneIds, movePoint, pointsOf, removePoint, resizeRow, rowAsDiffers, type RowChildAs } from '../utils/layout-sizes'

/** The ruler's range. */
export const WIDTH_MIN = 320
export const WIDTH_MAX = 1600
/** From this width up an edit changes the base (no point). */
export const WIDTH_BASE = 960
/** A width on the ruler: rounded and clamped to 320–1600. */
export const clampWidth = (w: number) => Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(w)))

export interface LayoutWidthEditOptions {
  /** The tree being edited. May build a new object on every read. */
  tree: () => LayoutTree
  /** The width the frame is shown at (its changes reflow the splitter). */
  shownWidth: () => number
  /** The width an edit counts at. */
  editWidth: () => number
  /** The host's own v-model prop. */
  modelValue: () => unknown
  /** What the host last emitted (recorded inside its own `update`). */
  lastEmitted: () => unknown
  /** Emit a new tree. */
  update: (next: LayoutTree) => void
}

export type LayoutWidthEditPatch = { collapsed?: string[], variants?: Record<string, string>, collapseStyle?: LayoutCollapseStyle }

/** The split's shown sizes, each child's `defaultSize` or an even share. */
function shownSizes(split: LayoutSplit): number[] {
  const even = 100 / split.children.length
  return split.children.map(c => c.defaultSize ?? even)
}

/** `sizes` are the ones `node` already shows (within 0.1) — a reflow, not a drag. */
export function isShownSizes(node: LayoutNode | null | undefined, sizes: number[]): boolean {
  if (node?.type !== 'split' || node.children.length !== sizes.length) return false
  return shownSizes(node).every((s, i) => Math.abs(s - sizes[i]!) <= 0.1)
}

/** Changing the shown width (or a fold/move/remove) reflows the splitter — NOT a user drag. */
const RESIZE_SUPPRESS_MS = 400

export function useLayoutWidthEdit(opts: LayoutWidthEditOptions) {
  const { t } = useT()

  // One drag is one edit (#5575): without a pointer (arrow keys on a handle) `dragBase`
  // is null and each step is its own edit.
  let dragBase: LayoutTree | null = null
  // A pane id made during a drag (a leaf folded into its button, #5795) stays the same id
  // for every step of that drag: one memo per drag.
  let dragIds = memoPaneIds()
  function startDrag() {
    dragBase = opts.tree()
    dragIds = memoPaneIds()
  }
  function endDrag() {
    dragBase = null
    dragIds = memoPaneIds()
  }
  const win = typeof window !== 'undefined' ? window : null
  useEventListener(win, 'pointerup', endDrag)
  useEventListener(win, 'pointercancel', endDrag)
  // A host's v-model hands our emit back as a reactive proxy — compare raw objects,
  // or every drag would end after its first step.
  watch(opts.modelValue, (v) => {
    if (toRaw(v) !== toRaw(opts.lastEmitted())) endDrag()
  })

  // Seed the window so the FIRST splitter reflow on mount (reka emits one for the initial
  // proportioning) doesn't author a point at the seed width either.
  let ignoreUntil = (import.meta.client ? Date.now() : 0) + 600
  /** Open the window in which the splitter's reflow authors nothing. */
  function ignoreReflow() {
    ignoreUntil = Date.now() + RESIZE_SUPPRESS_MS
  }

  /** The breakpoint points, ascending. */
  const points = computed(() => pointsOf(opts.tree()))
  /** The point the edit width is on, or null. */
  const pointHere = computed(() => {
    const w = opts.editWidth()
    return w < WIDTH_BASE && points.value.includes(w) ? w : null
  })
  /** The widest point below `w`, or null. */
  const pointBelow = (w: number) => points.value.filter(p => p < w).pop() ?? null

  /** The part of the slider where a change counts now (green). */
  const range = computed(() => {
    const w = opts.editWidth()
    if (w >= WIDTH_BASE) {
      const top = points.value[points.value.length - 1]
      return { from: top != null ? top + 1 : WIDTH_MIN, to: WIDTH_MAX }
    }
    const below = pointBelow(w)
    return { from: below != null ? below + 1 : WIDTH_MIN, to: w }
  })

  /** At 960 and wider: the base, above the top point (if any). */
  function baseText() {
    const top = points.value[points.value.length - 1]
    return top != null ? t('layout.editor.baseAbove', { width: top }) : t('layout.editor.baseEverywhere')
  }
  /** On a point: it counts from the next smaller point (if any) up to here. */
  function pointText(w: number) {
    const below = pointBelow(w)
    return below != null
      ? t('layout.editor.countsFromTo', { from: below + 1, width: w })
      : t('layout.editor.countsTo', { width: w })
  }
  /** The one line under the preview: what a change does here. */
  const panelText = computed(() => {
    const w = opts.editWidth()
    if (w >= WIDTH_BASE) return baseText()
    if (pointHere.value != null) return pointText(w)
    return t('layout.editor.makePoint', { width: w })
  })

  /** What the published page draws — for display only, never emitted. */
  const prepared = computed(() => prepareTiers(toEditorBands(opts.tree())))
  const resolved = computed(() => resolveLayoutAtWidth(prepared.value, opts.shownWidth()))

  // Author BY DEMONSTRATION (#5602): a change at the edit width counts from that width
  // down to the next smaller point, per field — never wider. Below 960 it makes a point.
  function editHere(patch: LayoutWidthEditPatch) {
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    opts.update(editAtWidth(opts.tree(), opts.editWidth(), v => ({ ...v, ...defined })))
  }

  // A splitter drag at the edit width is *also* a change — the new pane widths count
  // from this width down to the next smaller point (#5602). The renderer hands us the
  // resized split's path within the resolved root; the view at this width is structurally
  // identical, so the path applies there.
  // With `as` (the page editor's row, #5795) a drag can also fold a block into its button or
  // open it again: `resizeRow` saves the states and the shares; without it (the full-screen
  // editor) the sizes are saved as they are.
  function onResize(path: NodePath, sizes: number[], as?: readonly RowChildAs[]) {
    // Ignore reflow-induced resizes that ride a width change (see ignoreReflow).
    if (Date.now() < ignoreUntil || isReflow(path, sizes, as)) return
    opts.update(resizedTree(path, sizes, as))
  }

  /** Sizes equal to the ones shown, with every state as shown, are a reflow, not a drag. */
  function isReflow(path: NodePath, sizes: number[], as?: readonly RowChildAs[]): boolean {
    const node = getNode(resolved.value.root, path)
    return isShownSizes(node, sizes) && !(as && rowAsDiffers(node, as, resolved.value))
  }

  /** The tree after a resize step, counted from the tree at pointer-down. */
  function resizedTree(path: NodePath, sizes: number[], as?: readonly RowChildAs[]): LayoutTree {
    const base = dragBase ?? opts.tree()
    if (!as) return editAtWidth(base, opts.editWidth(), v => ({ ...v, root: applySizes(v.root, path, sizes) }))
    return resizeRow(base, opts.editWidth(), path, sizes, as, stepIds())
  }

  /** The id maker for one step: the drag's memo; without a pointer (arrow keys) a fresh one per step. */
  function stepIds(): (key: string) => string {
    return dragBase ? dragIds : memoPaneIds()
  }

  /** Move the point here to `value`. Returns the new point, or null when nothing changed (nothing emitted). */
  function movePointTo(value: number): number | null {
    const from = pointHere.value
    if (from == null) return null
    const base = opts.tree()
    const { tree: next, point } = movePoint(base, from, value)
    if (next === base) return null
    endDrag()
    // The splitter reflows when the slider follows the point; that is not a drag.
    ignoreReflow()
    opts.update(next)
    return point
  }

  /** « Remove this breakpoint »: the band below takes this one's settings. */
  function removePointHere() {
    const p = pointHere.value
    if (p == null) return
    endDrag()
    // The splitter reflows to the widths of the band above; without the window it re-authors the old ones.
    ignoreReflow()
    opts.update(removePoint(opts.tree(), p))
  }

  // Changing the SHOWN width reflows the reka splitter, which re-emits `layoutChange` for
  // the width-driven re-proportion — NOT a user drag. Sliding NAVIGATES widths.
  watch(opts.shownWidth, () => {
    endDrag()
    ignoreReflow()
  })

  return {
    points,
    pointHere,
    pointBelow,
    range,
    panelText,
    prepared,
    resolved,
    editHere,
    onResize,
    movePointTo,
    removePointHere,
    startDrag,
    endDrag,
    ignoreReflow,
  }
}
