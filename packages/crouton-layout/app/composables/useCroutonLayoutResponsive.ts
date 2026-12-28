/**
 * The explicit responsiveness layer, wired for components (WS5, #874).
 *
 * `resolveLayoutAtWidth` (pure, in `layout-responsive.ts`) is the precedence
 * brain; this composable is the thin reactive + provide/inject glue the renderer
 * uses:
 *  - `useCroutonLayoutResponsive(tree, width)` resolves the effective layout
 *    reactively as the measured container width changes, and splits it into the
 *    visible tree + the collapsed gutter rail.
 *  - `LAYOUT_VARIANTS_KEY` carries the active breakpoint's per-block widget
 *    variants down to `CroutonLayoutRenderer`, which merges a leaf's variant into
 *    its config (so a block reads `variant` like any other prop) — keeping the
 *    renderer free of breakpoint knowledge.
 */
import { computed, type ComputedRef, type InjectionKey, type MaybeRefOrGetter, type Ref, toValue } from 'vue'
import type { LayoutCollapseStyle, LayoutLeaf, LayoutNode, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { partitionCollapsed, resolveLayoutAtWidth, type CollapsedPane, type LayoutTierPlan, type ResolvedLayout } from '../utils/layout-responsive'

/** Injected variant map (`blockId` → variant) for the breakpoint in view. */
export const LAYOUT_VARIANTS_KEY: InjectionKey<Ref<Record<string, string>> | ComputedRef<Record<string, string>>> = Symbol('crouton-layout-variants')

/**
 * The tier plan a PUBLISHED `CroutonLayoutResponsiveRenderer` (view mode, no `width`) hands
 * to the view-mode splits (#4866): they draw every band at once as inline `--g/--s/--r-<edge>`
 * vars + the id-scoped classes of the host's band `<style>` (#5576), and hide folded panes
 * per band. Absent ⇒ unchanged.
 */
export interface LayoutTierPlanContext {
  plan: LayoutTierPlan
  /** Measured band edge after mount; null = unknown → keep every pane mounted. */
  tier: number | null
  /** The host's container name — every band class carries it (`g-<id>`, `h-<id>-<edge>`). */
  id: string
}
export const LAYOUT_TIER_PLAN_KEY: InjectionKey<ComputedRef<LayoutTierPlanContext | null>> = Symbol('crouton-layout-tier-plan')

/**
 * The KNOWN container width (px) the responsive renderer resolved at — a simulated `width`
 * (the device frame) or its own measured width. `CroutonLayoutRenderer` falls back to this
 * when its own ResizeObserver reads 0 (e.g. inside a `transform: scale()` device frame, where
 * the observer can report 0 / fire late) — so min-width enforcement AND the auto-stack reflow
 * still work there instead of silently no-opping into squished equal columns.
 */
export const LAYOUT_CONTAINER_WIDTH_KEY: InjectionKey<Ref<number> | ComputedRef<number>> = Symbol('crouton-layout-container-width')

/**
 * Editor-frame flag (#5468) — provided by `CroutonLayoutResponsiveRenderer`'s `inertBlocks`.
 * When true, `CroutonLayoutRenderer` makes each leaf wrapper `inert` +
 * `pointer-events-none select-none`, so block content takes no tap/scroll/focus while the
 * splitter handles, fold rails and in-place handles stay live. Only the breakpoint author's
 * frame sets it; absent ⇒ false.
 */
export const LAYOUT_INERT_BLOCKS_KEY: InjectionKey<Ref<boolean> | ComputedRef<boolean>> = Symbol('crouton-layout-inert-blocks')

/**
 * Buttons at ONE given width (#5689) — provided by `CroutonLayoutResponsiveRenderer` whenever
 * it has a `width` (the editors' frame); `buttons` is empty when no leaf is a button there, and
 * the widths still tell a split whether it is stacked (#5878). The published band plan
 * (`LAYOUT_TIER_PLAN_KEY`) is not used on that path: the width is known, so a split decides
 * block-or-button per child from this one list and draws it with plain inline styles.
 * Absent / null ⇒ unchanged.
 */
export interface LayoutWidthButtonsContext {
  /** `resolved.buttons` at this width (raw ids — match per leaf with `isLeafButton`). */
  buttons: string[]
  /** `resolved.collapsed` at this width (folded wins). */
  collapsed: string[]
  /** Each drawn node's width at this width (`nodeWidthsAt`) — is a split below its stack width? */
  widths: Map<LayoutNode, number>
}
export const LAYOUT_WIDTH_BUTTONS_KEY: InjectionKey<ComputedRef<LayoutWidthButtonsContext | null>> = Symbol('crouton-layout-width-buttons')

/**
 * In-place collapse context (WS6, #875) — provided by `CroutonLayoutResponsiveRenderer`
 * when the active breakpoint's collapse style is an *in-place* one (not `gutter-tabs`).
 * It tells the recursive `CroutonLayoutRenderer` which leaves to render as a collapsed
 * handle (and with which motion), and how to ask the host to expand one. Absent (the
 * default) ⇒ the renderer behaves exactly as before — so the plain renderer, the editor,
 * and the gutter-tabs path are untouched.
 */
export interface LayoutCollapseContext {
  /** `blockId`s collapsed in place at this width. */
  collapsedSet: Set<string>
  /** The motion for those collapsed panes. */
  style: LayoutCollapseStyle
  /** Ask the host to expand a collapsed pane (it owns the collapsed set). */
  expand: (blockId: string) => void
}
export const LAYOUT_COLLAPSE_KEY: InjectionKey<ComputedRef<LayoutCollapseContext | null>> = Symbol('crouton-layout-collapse')

/**
 * Open a block button's leaf (#5688) — provided by `CroutonLayoutResponsiveRenderer`,
 * each instance its own. Published path only; `null` elsewhere (a `width`, or
 * `interactive`), so `CroutonLayoutBlockButton`'s tap does nothing there.
 */
export const LAYOUT_BUTTON_OPEN_KEY: InjectionKey<ComputedRef<((leaf: LayoutLeaf) => void) | null>> = Symbol('crouton-layout-button-open')

export interface UseLayoutResponsive {
  /** The full resolution at the current width (root + dials + active checkpoint). */
  resolved: ComputedRef<ResolvedLayout>
  /** The arrangement with collapsed panes pulled out (null when all collapsed). */
  visibleRoot: ComputedRef<ResolvedLayout['root'] | null>
  /** The panes collapsed to the gutter rail at this width. */
  collapsedPanes: ComputedRef<CollapsedPane[]>
  /** Per-block widget variants for this width (provide under `LAYOUT_VARIANTS_KEY`). */
  variants: ComputedRef<Record<string, string>>
  /** The active checkpoint's `minWidth`, or null on the base. */
  activeBreakpoint: ComputedRef<number | null>
}

/**
 * Resolve a layout's authored breakpoints against a (usually measured) container
 * width, reactively. Pass the live width as a ref/getter so it tracks resizes.
 */
export function useCroutonLayoutResponsive(
  tree: MaybeRefOrGetter<LayoutTree>,
  width: MaybeRefOrGetter<number>,
): UseLayoutResponsive {
  const resolved = computed(() => resolveLayoutAtWidth(toValue(tree), toValue(width)))
  const partition = computed(() => partitionCollapsed(resolved.value.root, resolved.value.collapsed))

  return {
    resolved,
    visibleRoot: computed(() => partition.value.visible),
    collapsedPanes: computed(() => partition.value.collapsed),
    variants: computed(() => resolved.value.variants),
    activeBreakpoint: computed(() => resolved.value.activeBreakpoint),
  }
}
