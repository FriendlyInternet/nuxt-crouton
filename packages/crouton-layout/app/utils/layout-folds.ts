/**
 * A saved fold is read as a button (#5832, epic #3955 step 10d).
 *
 * On pages a folded block is no longer drawn as a side tab: it is a button at the same
 * widths. `foldsToButtons` rewrites a tree that still holds folds (`collapsed` on some
 * breakpoint) into the same layout with buttons, without touching the saved data — the
 * buttons are only written with the next real edit.
 *
 * Called by crouton-pages (render, the full-screen editor's seed, the page editor's box) and
 * by `CroutonLayoutResponsiveRenderer` on its published path (#6004, for its plan and its
 * resolved layout). Not by crouton-core's
 * `sanitizeLayoutTree`, nor at a given width: the Builder keeps its own hiding in `collapsed`.
 *
 * Pure (no Vue, no DOM).
 */
import type { LayoutBreakpoint, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { resolveLayoutAtWidth } from './layout-responsive'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A breakpoint entry we can read: an object with a finite number `minWidth`. */
const isReadableBreakpoint = (bp: unknown): bp is LayoutBreakpoint =>
  isRecord(bp) && typeof bp.minWidth === 'number' && Number.isFinite(bp.minWidth)

/** Does this breakpoint define its own `collapsed` (an empty list counts)? */
const definesCollapsed = (bp: LayoutBreakpoint): boolean => 'collapsed' in bp && bp.collapsed !== undefined
const definesButtons = (bp: LayoutBreakpoint): boolean => 'buttons' in bp && bp.buttons !== undefined

/**
 * Read every saved fold as a button at the same widths. Only a tree where some breakpoint
 * defines `collapsed` converts; anything else — and any shape that can't be read safely
 * (not an object, no `root`, `breakpoints` not a list, a breakpoint entry that isn't an
 * object with a finite number `minWidth`) — comes back as the same value.
 *
 * When it converts, each breakpoint that defines `collapsed` or `buttons` gets
 * `buttons` = the folds in force there + the buttons that count there (resolved on the
 * original tree at its `minWidth`), without doubles. `collapsed`, every `collapseStyle`
 * and the tree's `foldedOpen` go; every other key stays.
 */
export function foldsToButtons<T>(input: T): T {
  if (!hasSavedFold(input)) return input
  const tree = input as unknown as LayoutTree
  const breakpoints = tree.breakpoints!.map(bp => breakpointWithButtons(tree, bp))
  const { foldedOpen: _f, ...restTree } = tree
  return { ...restTree, breakpoints } as unknown as T
}

/** A readable tree (object with a `root`, every breakpoint readable) where some breakpoint defines `collapsed`. */
function hasSavedFold(input: unknown): boolean {
  const raw = readableBreakpoints(input)
  return !!raw && raw.some(definesCollapsed)
}

/** The breakpoints of an object with a `root`, when every entry is readable; else null. */
function readableBreakpoints(input: unknown): LayoutBreakpoint[] | null {
  const raw = rawBreakpoints(input)
  return Array.isArray(raw) && raw.every(isReadableBreakpoint) ? raw : null
}

/** `input.breakpoints` of an object with a `root`, unchecked; undefined otherwise. */
const rawBreakpoints = (input: unknown): unknown => (isRecord(input) && input.root ? input.breakpoints : undefined)

/** `bp` without `collapsed` / `collapseStyle`; with `buttons` = folds + buttons in force there when it set either. */
function breakpointWithButtons(tree: LayoutTree, bp: LayoutBreakpoint): LayoutBreakpoint {
  const { collapsed: _c, collapseStyle: _s, ...rest } = bp
  if (!definesCollapsed(bp) && !definesButtons(bp)) return rest
  const r = resolveLayoutAtWidth(tree, bp.minWidth)
  return { ...rest, buttons: [...new Set([...r.collapsed, ...r.buttons])] }
}
