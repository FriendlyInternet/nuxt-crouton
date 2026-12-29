/**
 * Pure LayoutSplit → Nuxt UI `SplitterItem[]` mapping for the editable panes
 * (`CroutonLayoutComposePane`, `CroutonLayoutEditorPane`) — #3707 — and the
 * renderer's splitter path (`CroutonLayoutRenderer`) — #3708.
 *
 * USplitter wraps reka-ui's Splitter: it renders one `SplitterPanel` per item
 * (keyed `item.id ?? index`) with a handle between each. Items deliberately
 * carry NO `id`, so panel keys stay index-based — `editor.resize(path, sizes)`
 * relies on sizes arriving in child order.
 *
 * Every item uses the shared slot `'pane'`, so a template needs a single
 * `<template #pane="{ index }">`. `ui.panel: 'block'` cancels the theme's
 * `panel: "flex"` (same override as crouton-sales' EventWorkspace shell), and
 * `class: 'overflow-hidden'` keeps the pre-USplitter panel class.
 */
import type { SplitterItem } from '@nuxt/ui'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'

/** Compose pane: default sizes only — NO minSize, NO id (keys stay index-based). */
export function composeSplitterItems(split: LayoutSplit): SplitterItem[] {
  const n = split.children.length
  return split.children.map(c => ({
    class: 'overflow-hidden',
    ui: { panel: 'block' },
    slot: 'pane',
    defaultSize: c.defaultSize ?? 100 / n,
  }))
}

/**
 * Editor pane: same as compose, plus `minSize` from the caller's px→% floor.
 * When the floors add up to more than 100 % (two 520 px Calendars in a 390 px
 * pane are 90 % each), they are scaled down to fit: the splitter cannot meet
 * them, and its attempt wrote sizes over 100 back into the tree and squeezed a
 * pane out of view (#5264).
 */
export function editorSplitterItems(
  split: LayoutSplit,
  minFor: (child: LayoutNode) => number,
): SplitterItem[] {
  const mins = fitMinSizes(split.children.map(c => minFor(c)))
  return composeSplitterItems(split).map((item, i) => ({ ...item, minSize: mins[i] }))
}

/** One item the page editor draws for a buttons-only child (#5912): a leaf (or nested box) and its full path. */
export interface EditorButtonItem {
  node: LayoutNode
  path: number[]
}

/**
 * The items the page editor draws for a buttons-only child at `path` (#5912), the way the page
 * hoists an away child's leaves (`hoistedButtons`): a split gives every leaf under it, in walk
 * order, deeper splits flattened, each with its full path; a leaf or a `nested` box (drawn as one
 * block, its inside not editable) is one item at its own path. The parent lays the items out.
 */
export function editorButtonItems(child: LayoutNode, path: number[]): EditorButtonItem[] {
  if (child.type !== 'split') return [{ node: child, path }]
  return child.children.flatMap((c, i) => editorButtonItems(c, [...path, i]))
}

/** What the page editor's row knows per child to draw it (#5795). */
export interface EditorRowShape {
  /** A leaf that folds into its button by dragging (`collapsible` at its button's width). */
  foldable: boolean[]
  /** A buttons-only sub-split: held at its button width, never dragged (`minSize = maxSize`). */
  fixed: boolean[]
  /** Each child's width when drawn as buttons, in percent of the row. */
  buttonPct: number[]
  /** The drawn sizes (`drawnRowSizes`), the splitter's `defaultSize`. */
  drawn: number[]
}

/**
 * The page editor's row (#5795): `editorSplitterItems` drawn at `drawn`, plus a foldable leaf
 * `collapsible` at its button's width (reka folds it once a drag gets it halfway between that
 * and its `minSize`), and a buttons-only sub-split pinned at its button width.
 */
export function editorRowItems(
  split: LayoutSplit,
  minFor: (child: LayoutNode) => number,
  shape: EditorRowShape,
): SplitterItem[] {
  return editorSplitterItems(split, minFor).map((item, i) => {
    const next: SplitterItem = { ...item, defaultSize: shape.drawn[i] ?? item.defaultSize }
    const pct = shape.buttonPct[i]!
    if (shape.fixed[i]) return { ...next, minSize: pct, maxSize: pct }
    if (shape.foldable[i]) return { ...next, collapsible: true, collapsedSize: pct }
    return next
  })
}

/**
 * The sizes a row is drawn at (#5795), in percent, adding up to 100: each button child
 * (`button[i]`, a button leaf or a buttons-only sub-split) takes its own `buttonPct`, the other
 * children (the panes) share the rest by their saved `shares`. Then a pane under its `minPct` is
 * raised to it, and the room comes from the other panes in proportion to what they have above
 * their own minimum — so a small saved share never draws a block under its smallest width,
 * where the splitter would fold it. With no button and no floor it returns the saved shares
 * (scaled to 100).
 */
export function drawnRowSizes(o: { shares: number[], button: boolean[], buttonPct: number[], minPct: number[] }): number[] {
  const n = o.shares.length
  const idx = Array.from({ length: n }, (_, i) => i)
  const panes = idx.filter(i => !o.button[i])
  const buttonSum = idx.reduce((s, i) => s + (o.button[i] ? o.buttonPct[i]! : 0), 0)
  const rest = Math.max(0, 100 - buttonSum)
  const shareSum = panes.reduce((s, i) => s + Math.max(0, o.shares[i]!), 0)
  const out = idx.map(i => (o.button[i]
    ? o.buttonPct[i]!
    : shareSum > 0 ? (Math.max(0, o.shares[i]!) / shareSum) * rest : rest / panes.length))
  raiseToMins(out, panes, o.minPct)
  // The floors don't fit: scale the panes back into the rest (the splitter cannot meet them either).
  const paneSum = panes.reduce((s, i) => s + out[i]!, 0)
  if (paneSum > rest + 1e-6) {
    for (const i of panes) out[i] = (out[i]! * rest) / paneSum
  }
  return out
}

/** Raise each pane in `out` under its minimum to it; the other panes give the room, by their slack. */
function raiseToMins(out: number[], panes: number[], minPct: number[]): void {
  const raised = new Set<number>()
  for (let pass = 0; pass < panes.length; pass++) {
    const need = raiseLow(out, panes, minPct, raised)
    if (need <= 0 || !giveRoom(out, panes.filter(i => !raised.has(i)), minPct, need)) return
  }
}

/** A pane's minimum, 0 when it has none. */
const floorOf = (minPct: number[], i: number) => minPct[i] ?? 0

/** Raise every not-yet-raised pane under its minimum to it; returns how much was added. */
function raiseLow(out: number[], panes: number[], minPct: number[], raised: Set<number>): number {
  let need = 0
  for (const i of panes) {
    const gap = floorOf(minPct, i) - out[i]!
    if (raised.has(i) || gap <= 1e-9) continue
    need += gap
    out[i] = out[i]! + gap
    raised.add(i)
  }
  return need
}

/** Take `need` from the `donors` by what they have above their minimum; false when they have none. */
function giveRoom(out: number[], donors: number[], minPct: number[], need: number): boolean {
  const slack = donors.map(i => Math.max(0, out[i]! - floorOf(minPct, i)))
  const total = slack.reduce((a, b) => a + b, 0)
  if (total <= 0) return false
  const take = Math.min(need, total)
  donors.forEach((i, k) => {
    out[i] = out[i]! - (slack[k]! / total) * take
  })
  return true
}

/** `mins` unchanged when they fit in 100 %; else scaled to fit (rounded down to 0.01). */
function fitMinSizes(mins: number[]): number[] {
  const total = mins.reduce((a, b) => a + b, 0)
  if (total <= 100) return mins
  return mins.map(m => Math.floor(m * 100 / total * 100) / 100)
}

/**
 * Handle classes per orientation. Plain `w-`/`h-` utilities (not
 * `data-[orientation=…]:` variants) so tailwind-merge replaces the theme's
 * `w-2`/`h-2` thickness. Literal class strings so Tailwind's scanner sees them.
 * Only the compose pane uses this thin handle; the page editors use {@link editorHandleClass}.
 */
const HANDLE_CLASS = {
  horizontal: { px: 'w-px' },
  vertical: { px: 'h-px' },
} as const

export function splitterHandleClass(direction: 'horizontal' | 'vertical', thickness: 'px'): string {
  return HANDLE_CLASS[direction][thickness]
}

/**
 * The page editors' handle (step 11b of #3955): as wide (vertical: as tall) as `--ui-layout-gap`,
 * no background of its own, with the visible line as a centred full-length `::after` — 1 px
 * (`px`, the full-screen editor) or 4 px (`1`, the page editor). Plain `w-`/`h-` so tailwind-merge
 * replaces the theme's `w-2`/`h-2`; the theme's `relative` and focus outline stay. Literal class
 * strings so Tailwind's scanner sees them.
 */
const EDITOR_HANDLE_CLASS = {
  horizontal: {
    px: 'w-(--ui-layout-gap) bg-transparent after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:w-px after:bg-border after:transition-colors hover:after:bg-primary',
    1: 'w-(--ui-layout-gap) bg-transparent after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:w-1 after:bg-border after:transition-colors hover:after:bg-primary',
  },
  vertical: {
    px: 'h-(--ui-layout-gap) bg-transparent after:absolute after:inset-x-0 after:top-1/2 after:-translate-y-1/2 after:h-px after:bg-border after:transition-colors hover:after:bg-primary',
    1: 'h-(--ui-layout-gap) bg-transparent after:absolute after:inset-x-0 after:top-1/2 after:-translate-y-1/2 after:h-1 after:bg-border after:transition-colors hover:after:bg-primary',
  },
} as const

export function editorHandleClass(direction: 'horizontal' | 'vertical', thickness: 'px' | '1'): string {
  return EDITOR_HANDLE_CLASS[direction][thickness]
}

/** In-place collapse context for {@link rendererSplitterItems}. */
export interface RendererCollapse {
  /** Per child: is its whole subtree collapsed at the current breakpoint? */
  collapsed: boolean[]
  /** The thin resting size (%) a collapsed panel shrinks to. */
  pct: number
  /** The active in-place collapse style → the `mq-co-<style>` transition class. */
  style: string
}

/**
 * Renderer split: the editor items, plus — when an in-place collapse style is
 * active — every panel `collapsible` at `collapsedSize: pct` with the style's
 * `mq-co-*` flex-grow transition class, and each collapsed child pinned to `pct`.
 * `collapse: null` (no in-place style) leaves the collapse keys off entirely.
 */
export function rendererSplitterItems(
  split: LayoutSplit,
  minFor: (child: LayoutNode) => number,
  collapse: RendererCollapse | null,
): SplitterItem[] {
  const items = editorSplitterItems(split, minFor)
  if (!collapse) return items
  return items.map((item, i) => {
    const next: SplitterItem = {
      ...item,
      collapsible: true,
      collapsedSize: collapse.pct,
      class: `overflow-hidden mq-co-${collapse.style}`,
    }
    if (collapse.collapsed[i]) {
      next.defaultSize = collapse.pct
      next.minSize = collapse.pct
    }
    return next
  })
}

/**
 * Renderer handle: one gap wide (`editorHandleClass(dir, 'px')`, a 1 px centred line) when
 * interactive; `invisible` with the gap width (paired with USplitter's `disabled`) when not —
 * the panes keep their gap, no draggable seam, out of the tab order.
 */
const INVISIBLE_HANDLE_CLASS = {
  horizontal: 'invisible w-(--ui-layout-gap)',
  vertical: 'invisible h-(--ui-layout-gap)',
} as const

export function rendererHandleClass(direction: 'horizontal' | 'vertical', interactive: boolean): string {
  if (!interactive) return INVISIBLE_HANDLE_CLASS[direction]
  return editorHandleClass(direction, 'px')
}

/**
 * Inline style for one pane of the renderer's HUG split (#986, #2562). A hug pane sizes
 * to its content; a fill pane shares the rest — and in a VERTICAL split it keeps its
 * block's minimum height, so an open hug form can't squash its neighbours to a sliver.
 */
export function hugPaneStyle(
  hug: boolean,
  direction: 'horizontal' | 'vertical',
  minHeight: number,
): Record<string, string> {
  if (hug) return { flex: '0 0 auto' }
  if (direction !== 'vertical') return { flex: '1 1 0' }
  return { flex: '1 1 0', minHeight: `${Math.round(minHeight)}px` }
}

/**
 * What to do with a panel given the WANTED collapsed state vs its live state.
 * `want === undefined` means "no collapse context" → never touch the panel.
 */
export function collapseAction(want: boolean | undefined, isCollapsed: boolean): 'collapse' | 'expand' | null {
  if (want === true && !isCollapsed) return 'collapse'
  if (want === false && isCollapsed) return 'expand'
  return null
}
