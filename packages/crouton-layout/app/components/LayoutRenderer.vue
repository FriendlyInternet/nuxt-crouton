<script setup lang="ts">
/**
 * CroutonLayoutRenderer — renders a layout *data tree* into resizable, nestable
 * panes using Nuxt UI's `USplitter` (Sprint 0 #713 → Sprint 1 #704 →
 * runtime min-width enforcement Sprint 3 #706 → USplitter #3708).
 *
 * - `split` node → a `USplitter` whose items come from `rendererSplitterItems`
 *   (one pane per child, recursing), with a resize handle between panes. Nesting =
 *   a splitter inside a pane. Handles are one gap wide with a centred line; when
 *   `!interactive` they are invisible (space kept) + disabled;
 *   in-place collapse runs through each pane slot's `collapse` / `expand` props
 *   (decided by `collapseAction`). In VIEW mode (`interactive=false`: a served page /
 *   Preview) without in-place collapse there's nothing to drag, so it renders plain
 *   flex at the stored proportions instead of the splitter — avoiding the splitter's
 *   internal ResizeObserver churn (the benign "loop completed" flood, #983) that a
 *   read-only view has no reason to pay for. Same proportions, no handles.
 * - `leaf` node  → one block, resolved id → component NAME through the
 *   ALLOWLISTED `croutonLayoutBlocks` registry (#704). An unknown id renders a
 *   safe fallback — NEVER an arbitrary component. Per-block config is sanitized
 *   against the block's declared schema before it reaches props.
 *
 * Min-width enforcement (#710): a horizontal pane refuses to shrink a block
 * below its declared `minWidth` — we measure the live group width and convert
 * each block's px floor to the splitter item's `minSize` (%) via
 * `panelMinSizePct`. Splitter primitives are SSR-safe (no <ClientOnly> needed);
 * the floor falls back to the authored `minSize` until the group has measured.
 *
 * Layout gap (#5851): every split's gap is `var(--ui-layout-gap)`. A renderer with nothing
 * « already padded » above it (`LAYOUT_PADDED_KEY`) is the outermost layout: it puts
 * `p-(--ui-layout-gap)` on its own root and provides the key, so nothing below pads again.
 */
import {
  computed,
  defineComponent,
  inject,
  nextTick,
  onMounted,
  provide,
  ref,
  watch,
  type ComponentPublicInstance,
  type CSSProperties,
  type PropType,
  type Ref,
} from 'vue'
import { useElementSize, unrefElement } from '@vueuse/core'
import { rendererSplitterItems, rendererHandleClass, collapseAction, hugPaneStyle } from '../utils/layout-splitter-items'
import type { LayoutNode, LayoutSplit } from '@fyit/crouton-core/app/types/layout'
import { isInPlaceCollapse } from '@fyit/crouton-core/app/types/layout'
import { minWidthResolver, panelMinSizePct, deriveSizing, pageRowTracks, splitStacks } from '../utils/layout-viability'
import { siblingKeys } from '../utils/layout-flip'
import { useLayoutFlip } from '../composables/useLayoutFlip'
import {
  awayTiers,
  findPlanPath,
  hideClasses,
  hoistedButtons,
  isSubtreeAway,
  isSubtreeCollapsed,
  partitionCollapsed,
  widthBandPlan,
  splitStackAt,
  stackClass,
  stackedRowTracks,
  tierVisibleChildren,
  type HoistedButton,
  type StackedRowEntry,
} from '../utils/layout-responsive'
import LayoutBlockButton, { type LayoutBlockButtonItem } from './LayoutBlockButton.vue'
import LayoutWidthSplit, { type LayoutWidthSplitEntry } from './LayoutWidthSplit.vue'
import {
  LAYOUT_VARIANTS_KEY,
  LAYOUT_COLLAPSE_KEY,
  LAYOUT_CONTAINER_WIDTH_KEY,
  LAYOUT_TIER_PLAN_KEY,
  LAYOUT_INERT_BLOCKS_KEY,
  LAYOUT_WIDTH_BUTTONS_KEY,
  type LayoutTierPlanContext,
  type LayoutWidthButtonsContext,
} from '../composables/useCroutonLayoutResponsive'
import { LAYOUT_RENDER_CONTEXT_KEY, type LayoutRenderContext } from '../composables/useCroutonLayoutRenderContext'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { withDefaultSource } from '../utils/layout-sources'
import { injectLayoutStoreScope, provideLayoutStoreScope } from '../composables/useLayoutStoreScope'
import { useLayoutLeafBinding } from '../composables/useLayoutLeafBinding'
import { useSplitterFollow, splitterShownSizes } from '../composables/useSplitterFollow'
import { LAYOUT_GAP_FALLBACK, LAYOUT_GAP_PX_KEY, LAYOUT_PADDED_KEY } from '../utils/layout-gap'

const props = withDefaults(
  defineProps<{
    node: LayoutNode
    /**
     * Whether the splitter is draggable. `true` (default) is the authoring
     * affordance — the editor / breakpoint-author / compose paths keep their
     * resize handles. `false` is VIEW mode: a served layout renders at its
     * breakpoint-resolved sizes with no draggable dividers (the end user doesn't
     * redefine the layout). Stacking/min-width logic is unaffected either way —
     * this gates only the handles. Threaded through the recursion. (#937)
     */
    interactive?: boolean
    /**
     * BOUNDED view (#5222): the host is a fixed-height box (crouton-pages `PaneBlock`),
     * so instead of page-flow (content-height, #983) the render fills its host: the
     * grid is `height:100%`, rows share it as `fr`, side-by-side panes are capped at the
     * box height, and each leaf scrolls inside its pane. Threaded through the recursion
     * like `interactive`. Default `false` → today's page-flow render, byte-for-byte.
     */
    bounded?: boolean
  }>(),
  { interactive: true, bounded: false },
)

// The layout gap (#5851): a bare renderer (nothing « already padded » above) pads its own root once.
const padded = inject(LAYOUT_PADDED_KEY, false)
if (!padded) provide(LAYOUT_PADDED_KEY, true)
/** The root's own padding: the outermost layout only. */
const selfPad = padded ? '' : 'p-(--ui-layout-gap)'

// A leaf/nested wrapper fills its pane when authoring (`interactive`) or bounded (#5222).
const fill = computed(() => props.interactive || props.bounded)
// Bounded (#5222): `overscroll-contain` stops scroll chaining — a finger on a pane that is
// already at its top or end keeps the gesture in the pane instead of handing it to the
// page (iOS Safari: after the page had scrolled once, the list stopped scrolling).
/** The leaf wrapper: bounded view also scrolls, so a block that drops the class still scrolls (#5222). */
const leafWrapperClass = computed(() => (props.interactive ? 'h-full' : props.bounded ? 'h-full min-h-0 overflow-auto overscroll-contain' : ''))
/** The block itself: fills + scrolls when authoring or bounded; page-flow otherwise (#983). */
const leafBlockClass = computed(() => (
  props.interactive ? 'h-full w-full overflow-auto' : props.bounded ? 'h-full w-full overflow-auto overscroll-contain' : 'w-full'
))

// Per-block widget variant overrides for the authored breakpoint in view (WS5
// #874), provided by CroutonLayoutResponsiveRenderer. Absent (plain renderer) →
// no overrides. A leaf's variant is merged into its config so the block can read
// `variant` like any other prop.
const variants = inject(LAYOUT_VARIANTS_KEY, ref({} as Record<string, string>))
// Editor frame (#5468): the blocks are drawn but take no tap/scroll/focus. Provided by
// `CroutonLayoutResponsiveRenderer`'s `inertBlocks`; absent ⇒ false (unchanged HTML).
const inertBlocks = inject(LAYOUT_INERT_BLOCKS_KEY, ref(false))

// Render context (#983): a read-only render (`interactive=false` — a served page
// or the builder board's live preview) is a PAGE; the authoring render is ADMIN.
// A data-bound leaf (a collection list) injects this to pick a content-sized page
// render vs the fill-and-scroll admin render. Threaded consistently through the
// recursion, so providing it per-instance off THIS node's `interactive` is exact.
provide<Ref<LayoutRenderContext>>(
  LAYOUT_RENDER_CONTEXT_KEY,
  computed(() => (props.interactive ? 'admin' : 'page')),
)

// In-place collapse context (WS6 #875), provided only when an in-place collapse
// style is active. Absent (the default — plain renderer, editor, gutter-tabs path)
// → every branch below behaves exactly as before.
const collapseCtx = inject(LAYOUT_COLLAPSE_KEY, computed(() => null))
const inPlace = computed(() => {
  const c = collapseCtx.value
  return !!c && isInPlaceCollapse(c.style)
})
// A leaf renders as a collapse handle (instead of its block) when it's collapsed
// in place at the current breakpoint.
const leafCollapsed = computed(() =>
  props.node.type === 'leaf' && inPlace.value && !!collapseCtx.value?.collapsedSet.has(props.node.blockId),
)
// Cover the leaf's block (#5468) — never an in-place collapse handle, which stays tappable.
const coverLeaf = computed(() => props.node.type === 'leaf' && inertBlocks.value && !leafCollapsed.value)

const emit = defineEmits<{
  /** Bubbled up on resize so the owner can persist sizes into its tree. */
  layoutChange: [node: LayoutSplit, sizes: number[]]
}>()

const { blocks, resolveComponentName, sanitizeConfig } = useCroutonLayoutBlocks()
const { t } = useT()

// Layout stores (#3650): an outermost renderer with no `CroutonLayoutStoreScope`
// above it creates one from its node's leaf sources (no options — a node carries no
// `sources` map). Nested renderers always find the parent's scope, so they never
// create one. Every leaf is then fed through the one binding helper. Both read the node
// with its blocks' default sources filled in (#5206), so a leaf with no `source` still
// gets the store its block declares.
const filledNode = computed(() => withDefaultSource(props.node, blocks.value))
const outerScope = injectLayoutStoreScope()
const storeScope = outerScope ?? provideLayoutStoreScope(collectLayoutStores({ renderer: 'panes', root: filledNode.value }))
const binding = useLayoutLeafBinding(filledNode, storeScope)

// Allowlisted: only ids registered in croutonLayoutBlocks resolve to a component.
const componentName = computed<string | null>(() =>
  props.node.type === 'leaf' ? resolveComponentName(props.node.blockId) : null,
)
const safeConfig = computed<Record<string, unknown>>(() => {
  if (props.node.type !== 'leaf') return {}
  const config = sanitizeConfig(props.node.blockId, props.node.config)
  const variant = variants.value[props.node.blockId]
  // The authored breakpoint's widget variant wins over the stored config.
  return variant ? { ...config, variant } : config
})

// Live width of THIS split's group → converts each child's px min-width floor
// to a percentage min-size for its panel (horizontal splits only).
// Measured on ONE wrapper `<div>` (`measureRef`) around the stacked / hug / USplitter branches,
// so switching between them never changes the measured element. (VueUse resets the width to 0
// when its target changes, which made a phone stack ↔ splitter loop forever, #3753/#3771.)
// `groupRef` is a plain ref on the ACTIVE branch (stacked / hug `<div>` or the USplitter
// instance — `unrefElement` resolves a component to its root), used only by FLIP.
const measureRef = ref<HTMLElement | null>(null)
const groupRef = ref<HTMLElement | ComponentPublicInstance | null>(null)
// A plain ref on the VIEW-mode grid wrapper so FLIP can find its `[data-crouton-pane]` children
// (#1178 view path). Deliberately NOT `groupRef` — it must never reach `useElementSize` (no RO).
const viewGridRef = ref<HTMLElement | ComponentPublicInstance | null>(null)
const { width: groupWidth, height: groupHeight } = useElementSize(measureRef)
const minWidthFor = computed(() => minWidthResolver(blocks.value))

// The width to reason about min-sizes / stacking with: our own measured group width, or — when
// that reads 0 (a transform-scaled device frame breaks the ResizeObserver) — the known container
// width the responsive renderer resolved at. Without this the px→% min-size math divides by 0 and
// every floor collapses to 0, so panes squish into equal clipped columns instead of stacking.
const injectedWidth = inject(LAYOUT_CONTAINER_WIDTH_KEY, ref(0))
const basisWidth = computed(() => groupWidth.value || injectedWidth.value)

// The gap in px (step 11b): each handle is one gap wide, so a floor counts one gap per handle.
const gapPx = inject(LAYOUT_GAP_PX_KEY, ref(LAYOUT_GAP_FALLBACK))

function panelMin(child: LayoutNode): number {
  if (props.node.type !== 'split') return 0
  return panelMinSizePct(props.node.direction, child, basisWidth.value, minWidthFor.value, gapPx.value, props.node.children.length)
}

// Auto-stack to a full-width column (#852 follow-up): a horizontal split whose children
// can't fit side-by-side at their min-widths stops being columns and stacks vertically
// (each pane full width). This is the responsive reflow the /hide-recipes spike proved
// (row→column by available width), brought into the real renderer so a desktop-composed
// layout adapts on mobile with NO authored breakpoint. `splitStacks` decides it — the
// page's own threshold (`softMinWidth`), shared with the editor pane (#5504) — so Preview,
// the editor frame and the Builder stack at the same width as the published page; layouts
// that DO fit are unchanged. Kept off the in-place-collapse path (that owns its own
// splitter reflow).
const shouldStack = computed(() =>
  props.node.type === 'split'
  && !inPlace.value
  && splitStacks(props.node, basisWidth.value, minWidthFor.value),
)

/** A nested split was resized: pass it up unchanged. */
function relayLayout(node: LayoutSplit, sizes: number[]) {
  emit('layoutChange', node, sizes)
}

function onLayout(sizes: number[]) {
  // The follow pass's own layouts (#5627) are never an edit.
  if (follow.onLayout(sizes)) return
  if (props.node.type === 'split') emit('layoutChange', props.node, sizes)
}

// --- Hug a pane INSIDE a split (#986 UI half) ------------------------------------
// A block declares its own sizing (`sizing: { width, height: 'fill' | 'hug' }`); the
// typed contract derives it (`deriveSizing` — a composite always fills, a leaf uses its
// descriptor). The Preview already hugs at the REGION level; this honours it one level
// deeper — a pane whose resolved sizing ALONG the split axis is `hug` sizes to its content
// (`flex: 0 0 auto`) while the `fill` siblings share the rest. Engages ONLY when a split
// actually contains a hug pane along its axis, so an all-`fill` layout renders through the
// USplitter below byte-for-byte unchanged. Off for the in-place-collapse path
// (which owns its own splitter reflow). NB: direct `fill` siblings of a hug pane share
// space without a draggable seam here — compose them as a sub-split to keep an inner
// splitter (that sub-split recurses through the USplitter path).
const hugAlongAxis = computed<boolean[]>(() => {
  if (props.node.type !== 'split') return []
  const horizontal = props.node.direction === 'horizontal'
  return props.node.children.map((child) => {
    const d = deriveSizing(child, blocks.value)
    return (horizontal ? d.width : d.height) === 'hug'
  })
})
// Stacked (#5099): a Fit pane is as tall as what it shows — no 288px floor; Fill panes and sub-splits (always derive fill) keep it.
const stackedHug = computed<boolean[]>(() =>
  props.node.type === 'split' ? props.node.children.map(c => deriveSizing(c, blocks.value).height === 'hug') : [],
)
const hasHug = computed(() =>
  props.node.type === 'split' && !inPlace.value && !shouldStack.value && hugAlongAxis.value.some(Boolean),
)

// --- Follow the shown sizes (#5627) -------------------------------------------------
// reka reads `defaultSize` only when a panel registers, so a change from outside (a removed
// breakpoint, another width, a new tree) would leave the drawn line where it was. The
// interactive USplitter moves its panels there through each pane slot's `resize`; folded in
// place stays off (`PaneCollapseSync` alone moves those panes).
const follow = useSplitterFollow({
  shown: () => (props.node.type === 'split' ? splitterShownSizes(props.node.children) : null),
  enabled: () => props.interactive && !inPlace.value && !widthSplit.value && !shouldStack.value && !hasHug.value,
})
const PaneResize = follow.PaneResize

// --- VIEW-mode layout (#1178, #2567) ----------------------------------------------
// A read-only (`!interactive`) split is laid out from the declared sizing contract
// alone — proportions, floors, hug — with no ResizeObserver here, and this component
// generates no CSS itself. Under a published `CroutonLayoutResponsiveRenderer`
// (`LAYOUT_TIER_PLAN_KEY`, #4866) the per-band values become inline `--g/--s/--r-<edge>`
// vars, switched by one small per-layout `<style>` from the responsive renderer — numbers
// + id only, no escaped characters (unlike #2567's per-split style, #5576).
//
// HORIZONTAL: a wrapping flex row that switches to a stack at the split's own soft
// floor (the sum of its children's floors). Each fill child's basis is
// `(var(--stack-at) - 100%) * 999`: hugely negative above the threshold (→ 0, so the
// children share the row by flex-grow = their proportions) and hugely positive below
// it (each child takes a full row → all stack at once). The threshold is an inline
// CSS variable, so the server and the browser render the same thing. (It replaced a
// per-split `<style>` container query whose text the server HTML-escaped: a phone saw
// the wrong arrangement until hydration, plus a mismatch on every load — #2567.)
// `100%` is the split's own width, so a split inside a narrow pane stacks too.
//
// VERTICAL: a grid whose rows FLOW to content (`auto`, floored at min-height): a page
// render scrolls as one document instead of carving the frame into `fr` slabs (#983).
const childSizings = computed(() =>
  props.node.type === 'split' ? props.node.children.map(c => deriveSizing(c, blocks.value)) : [],
)
const viewHorizontal = computed(() => props.node.type === 'split' && props.node.direction === 'horizontal')

// --- Buttons at a given `width` (#5689) -------------------------------------------
// The editors draw a layout at a chosen width (« Aperçu », the full-screen editor); the
// responsive renderer then provides that width's button list (no band plan, no container).
// A split with a child that is only buttons there draws, per child, its buttons (if away)
// or its pane — never both — with the view styles in their no-plan form, `bounded` on. Below
// its own stack width it is a column whose buttons keep their height and place (the
// published page's `stackedButtonCss`, here as plain inline styles). Null ⇒ unchanged.
const widthCtx = inject(LAYOUT_WIDTH_BUTTONS_KEY, computed<LayoutWidthButtonsContext | null>(() => null))
/** Per child: the buttons drawn in its place at this width (`[]` = it draws itself). */
const widthChildButtons = computed<HoistedButton[][]>(() => {
  const ctx = widthCtx.value
  if (!ctx || props.node.type !== 'split') return []
  const plan = widthBandPlan(ctx)
  return props.node.children.map(c => hoistedButtons(c, plan))
})
const widthSplit = computed(() => widthChildButtons.value.some(b => b.length > 0))
/** Per child: drawn as nothing of its own at this width (its buttons stand in for it). */
const widthAway = computed<boolean[]>(() => {
  const ctx = widthCtx.value
  if (!widthSplit.value || !ctx || props.node.type !== 'split') return []
  const c = new Set(ctx.collapsed)
  const b = new Set(ctx.buttons)
  return props.node.children.map(ch => isSubtreeAway(ch, c, b))
})
/** A horizontal button split below its own stack width → a column (buttons stay in view). */
const widthStacked = computed(() => {
  if (!widthSplit.value || !viewHorizontal.value) return false
  const w = widthCtx.value?.widths.get(props.node) ?? injectedWidth.value
  return w < viewStackThreshold.value
})
/**
 * A bounded horizontal split below its own stack width at a given width, button or not
 * (#5878): a column whose `hug` panes keep their content height (no plan — inline styles;
 * the published page does it in `stackedButtonCss`). With a button `widthStacked` draws it.
 */
const widthColumn = computed(() => {
  const ctx = widthCtx.value
  if (!boundedView.value || usePlan.value || !viewHorizontal.value || !ctx) return false
  return (ctx.widths.get(props.node) ?? injectedWidth.value) < viewStackThreshold.value
})
/** Template branches: a view-mode split with a button at a given width (#5689), else the view split. */
const viewWidthSplit = computed(() => !props.interactive && widthSplit.value)
const viewSplit = computed(() => props.node.type === 'split' && !props.interactive && !inPlace.value)
/** `bounded` for the view styles: on for a button split at a given width (#5689). */
const boundedView = computed(() => props.bounded || widthSplit.value)
const viewStackThreshold = computed(() =>
  viewHorizontal.value ? Math.round(deriveSizing(props.node, blocks.value).softMinWidth) : 0,
)
// --- Tier plan (#4866) --------------------------------------------------------
// A published responsive renderer provides its band plan: this split (found in
// `plan.root` by reference) then draws every band at once — sizes as `--g-<edge>`, the
// stack threshold as `--s-<edge>`, row tracks as `--r-<edge>` — switched by the classes
// `g-/k-/r-<id>` of one small per-layout `<style>` from the responsive renderer (numbers +
// id only, no escaped characters — unlike #2567's per-split style), and its folded panes'
// wrappers get per-band hide classes `h-<id>-<edge>`.
// A node not in `plan.root` (or no plan at all) renders exactly as before.
const tierCtx = inject(LAYOUT_TIER_PLAN_KEY, computed<LayoutTierPlanContext | null>(() => null))
const planSizes = computed<Record<number, number[]> | null>(() => {
  const ctx = tierCtx.value
  if (!ctx || props.node.type !== 'split') return null
  const key = findPlanPath(ctx.plan.root, props.node)
  return key ? (ctx.plan.sizes.get(key.join('.')) ?? null) : null
})
const usePlan = computed(() => planSizes.value != null)

/** Bounded rows (#5222): the rows share the box by their sizes — no `auto` growth. */
function boundedRows(sizes: number[]): string {
  return sizes.map(s => `minmax(0, ${s}fr)`).join(' ')
}

type TierPlan = LayoutTierPlanContext['plan']

/** A horizontal split's row: a wrapping flex row (+ per-tier stack thresholds under a plan). */
function horizontalGridStyle(node: LayoutSplit, plan: TierPlan | null, base: CSSProperties): CSSProperties {
  // Top-aligned (#3865, owner rule): the row is as tall as its tallest pane; a shorter pane
  // keeps its own height at the top instead of stretching. `alignContent` keeps wrapped
  // (stacked) lines packed at the top inside a fixed-height box (crouton-pages PaneBlock).
  // Bounded (#5222): panes stretch to the box (each capped by `viewChildStyle`), and a
  // stacked split scrolls as one inside the box.
  const align: CSSProperties = boundedView.value
    ? { alignItems: 'stretch', alignContent: 'stretch', overflowY: 'auto' }
    : { alignItems: 'flex-start', alignContent: 'flex-start' }
  const flex: CSSProperties = { ...base, display: 'flex', flexWrap: 'wrap', ...align }
  // Stacked at a given width (#5878): a nowrap column, so a `hug` pane keeps its content height.
  const column: CSSProperties = widthColumn.value ? { flexDirection: 'column', flexWrap: 'nowrap' } : {}
  if (!plan) return { ...flex, '--stack-at': `${viewStackThreshold.value}px`, ...column }
  const vars: Record<string, string> = {}
  for (const t of plan.tiers) vars[`--s-${t}`] = `${splitStackAt(node, plan.collapsed[t] ?? [], blocks.value)}px`
  return { ...flex, ...vars }
}

/**
 * A vertical split's tracks at tier `t`, in DOM order (#5687): per child, one `auto` per
 * button shown at `t`, then the pane's own track when it is not away at `t`. With no
 * buttons this is exactly the list of shown panes' tracks.
 */
function interleavedTracks(node: LayoutSplit, plan: TierPlan, t: number, paneTrack: (c: LayoutNode, i: number) => string): string {
  const c = new Set(plan.collapsed[t])
  const b = new Set(plan.buttonIds?.[t] ?? [])
  const tracks: string[] = []
  node.children.forEach((child, i) => {
    for (const btn of childButtons(i)) if (btn.tiers.includes(t)) tracks.push('auto')
    if (!isSubtreeAway(child, c, b)) tracks.push(paneTrack(child, i))
  })
  return tracks.length ? tracks.join(' ') : 'none'
}

/**
 * Bounded rows at tier `t` (#5222): that size checkpoint's own sizes, minus away children; a
 * button is `auto` (#5687). Exactly one pane left and it is `hug` (#5878): nobody to share
 * with, so it is as tall as its content (`minmax(0, max-content)`, the grid `align-content: start`).
 */
function boundedTierRows(node: LayoutSplit, plan: TierPlan, t: number): string {
  const n = node.children.length
  const c = new Set(plan.collapsed[t])
  const b = new Set(plan.buttonIds?.[t] ?? [])
  const shown = node.children.filter(ch => !isSubtreeAway(ch, c, b)).length
  // `planSizes[t]` is indexed by the original child position, folded children included.
  return interleavedTracks(node, plan, t, (ch, i) => (shown === 1 && stackedHug.value[i]
    ? 'minmax(0, max-content)'
    : `minmax(0, ${planSizes.value?.[t]?.[i] ?? ch.defaultSize ?? 100 / n}fr)`))
}

/** Page-flow rows at tier `t` (#983): each shown pane's track (its folds pulled), a button is `auto` (#5687). */
function pageTierRows(node: LayoutSplit, plan: TierPlan, t: number): string {
  const collapsed = plan.collapsed[t] ?? []
  return interleavedTracks(node, plan, t, c => pageRowTracks([partitionCollapsed(c, collapsed).visible ?? c], blocks.value))
}

/** A vertical split's row tracks: bounded `fr` shares (#5222) or page-flow tracks (#983). */
function verticalGridStyle(node: LayoutSplit, plan: TierPlan | null): CSSProperties {
  if (!plan) {
    const n = node.children.length
    const rows = boundedView.value
      ? boundedRows(node.children.map(c => c.defaultSize ?? 100 / n))
      : pageRowTracks(node.children, blocks.value)
    return { gridTemplateRows: rows }
  }
  const vars: Record<string, string> = {}
  for (const t of plan.tiers) {
    if (props.bounded) {
      vars[`--r-${t}`] = boundedTierRows(node, plan, t)
      continue
    }
    vars[`--r-${t}`] = pageTierRows(node, plan, t)
  }
  // Bounded (#5878): a lone `hug` pane's row ends at its content — keep it at the top. No
  // effect while the `fr` rows fill the box.
  return props.bounded ? { ...vars, alignContent: 'start' } : vars
}

const viewGridStyle = computed<CSSProperties>(() => {
  // `minHeight:100%` (not a fixed `height`) so a short page still fills its frame
  // but a tall one grows past it and the frame scrolls as one — no nested scrollbars. (#983)
  // Bounded (#5222): a fixed `height:100%` — the box keeps its height, panes scroll inside.
  const base: CSSProperties = boundedView.value
    ? { gap: 'var(--ui-layout-gap)', height: '100%', width: '100%' }
    : { gap: 'var(--ui-layout-gap)', minHeight: '100%', width: '100%' }
  if (props.node.type !== 'split') return { ...base, display: 'grid' }
  const plan = usePlan.value ? tierCtx.value!.plan : null
  if (viewHorizontal.value) return horizontalGridStyle(props.node, plan, base)
  return { ...base, display: 'grid', ...verticalGridStyle(props.node, plan) }
})
/** The grid's per-band class: stack threshold (horizontal) or row tracks (vertical). */
const viewGridClass = computed(() => {
  const ctx = tierCtx.value
  if (!usePlan.value || !ctx) return ''
  return viewHorizontal.value ? [`k-${ctx.id}`, stackName.value].filter(Boolean).join(' ') : `r-${ctx.id}`
})

function viewChildStyle(i: number): CSSProperties {
  if (props.node.type !== 'split' || !viewHorizontal.value) return {}
  // No longer stretched (#3865), so floor each Fill pane at its block's minimum height — the
  // same floor the vertical grid uses. A Fit (`height: 'hug'`) pane gets no floor: it is as
  // tall as what it shows (#5154).
  const fit = childSizings.value[i]!.height === 'hug'
  // Bounded (#5222): cap each pane at the box height. The row wraps, so it is multi-line and a
  // line is as tall as its tallest pane — without the cap a tall block grows the line past the box.
  const cap: CSSProperties = boundedView.value ? { maxHeight: '100%' } : {}
  const floorStyle: CSSProperties = fit ? { ...cap } : { minHeight: `${Math.round(childSizings.value[i]!.minHeight)}px`, ...cap }
  // A hug pane keeps its content width (no block declares width-hug today).
  if (hugAlongAxis.value[i]) return { flex: '0 0 auto', ...floorStyle }
  const child = props.node.children[i]!
  const size = child.defaultSize ?? (100 / props.node.children.length)
  const floor = Math.round(childSizings.value[i]!.hardMinWidth)
  const rest = {
    flexShrink: '1',
    flexBasis: 'calc((var(--stack-at) - 100%) * 999)',
    // The floor includes the block's share of the gap (#5851), so the row stacks at the same width.
    minWidth: `min(calc(${floor}px - var(--ui-layout-gap)), 100%)`,
    ...floorStyle,
  }
  // Stacked at a given width (#5878): a `hug` pane its content height, a `fill` pane grows
  // from its `minHeight`; both at most the box (`maxHeight` in `floorStyle`).
  if (widthColumn.value) {
    const { flexShrink: _s, flexBasis: _b, ...col } = rest
    return { ...col, flex: fit ? '0 0 auto' : '1 0 auto' }
  }
  const sizes = planSizes.value
  if (!sizes) return { flexGrow: String(size), ...rest }
  const vars: Record<string, string> = {}
  for (const t of tierCtx.value!.plan.tiers) vars[`--g-${t}`] = String(sizes[t]?.[i] ?? size)
  return { ...vars, ...rest }
}
/**
 * Given width (#5689): one `auto` row per button, then the pane's `fr` share unless it is away.
 * Exactly one pane left and it is `hug` (#5878): `minmax(0, max-content)`, like `boundedTierRows`.
 */
function widthRows(node: LayoutSplit): string {
  const n = node.children.length
  const shown = node.children.filter((_, i) => !widthAway.value[i]).length
  const tracks: string[] = []
  node.children.forEach((c, i) => {
    for (const _b of widthChildButtons.value[i] ?? []) tracks.push('auto')
    if (widthAway.value[i]) return
    tracks.push(shown === 1 && stackedHug.value[i] ? 'minmax(0, max-content)' : `minmax(0, ${c.defaultSize ?? 100 / n}fr)`)
  })
  return tracks.length ? tracks.join(' ') : 'none'
}
/** Given width, stacked with a button (#5878): the rows in DOM order — one per button group (at its run's start) or pane. */
function widthStackedRows(): StackedRowEntry[] {
  const entries: StackedRowEntry[] = []
  widthAway.value.forEach((away, i) => {
    if (!away) entries.push(stackedHug.value[i] ? 'hug' : 'fill')
    else if (widthButtonItems(i).length) entries.push('button')
  })
  return entries
}
/** Given width (#5689): the split's own style — the no-plan view style, rows or column added. */
const widthGridStyle = computed<CSSProperties>(() => {
  const s = viewGridStyle.value
  if (props.node.type !== 'split') return s
  if (!viewHorizontal.value) return { ...s, gridTemplateRows: widthRows(props.node), alignContent: 'start' }
  // Stacked (#5878): a one-column grid with the page's rows (`stackedRowTracks`).
  return widthStacked.value
    ? { ...s, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: stackedRowTracks(widthStackedRows()), alignContent: 'start' }
    : s
})
/** Given width (#5689): child `i`'s pane — stacked, the grid rows size the panes (`stackedRowTracks`). */
function widthChildStyle(i: number): CSSProperties {
  const base = viewChildStyle(i)
  if (!widthStacked.value) return base
  const rest = Object.fromEntries(Object.entries(base).filter(([k]) => !['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'minHeight', 'maxHeight'].includes(k)))
  return { ...rest, minHeight: '0' }
}
/**
 * Given width (#5689): the buttons drawn just before child `i`'s pane. Stacked, a run of
 * consecutive buttons is drawn at its first child, as one wrapping group (`widthGroupStyle`).
 */
function widthButtonItems(i: number): LayoutBlockButtonItem[] {
  const style = viewHorizontal.value ? BUTTON_ITEM_STYLE : BUTTON_COLUMN_STYLE
  const items = (j: number): LayoutBlockButtonItem[] => (widthChildButtons.value[j] ?? [])
    .map(b => ({ key: `w-${j}-${b.key}`, blockId: b.leaf.blockId, style, inert: inertBlocks.value }))
  if (!widthStacked.value) return items(i)
  if (i > 0 && widthAway.value[i - 1]) return []
  const out: LayoutBlockButtonItem[] = []
  for (let j = i; j < widthAway.value.length && widthAway.value[j]; j++) out.push(...items(j))
  return out
}
// Stacked (#5689): a run of buttons is one wrapping row, the layout gap between (#5851) — `stackedButtonCss`'s `-g`.
const WIDTH_GROUP_STYLE = 'display:flex;flex:0 0 auto;flex-wrap:wrap;align-items:flex-start;gap:var(--ui-layout-gap);padding:0'
/** Given width (#5689): one entry per child for `CroutonLayoutWidthSplit` — its buttons or its pane. */
const widthEntries = computed<LayoutWidthSplitEntry[]>(() => {
  if (!widthSplit.value || props.node.type !== 'split') return []
  return props.node.children.map((child, i) => {
    const buttons = widthButtonItems(i)
    return {
      key: String(i),
      child,
      buttons,
      groupStyle: widthStacked.value && buttons.length ? WIDTH_GROUP_STYLE : null,
      paneStyle: widthAway.value[i] ? null : widthChildStyle(i),
    }
  })
})

/** The bands at which child `i`'s whole subtree is away — folded or buttons (→ its wrapper hides there). */
function paneHideTiers(i: number): number[] {
  const ctx = tierCtx.value
  if (!usePlan.value || !ctx || props.node.type !== 'split') return []
  return awayTiers(props.node.children[i]!, ctx.plan)
}
/** The buttons drawn just before child `i`'s pane (#5687): published plan only. */
function childButtons(i: number): HoistedButton[] {
  const ctx = tierCtx.value
  if (!usePlan.value || !ctx || props.node.type !== 'split') return []
  return hoistedButtons(props.node.children[i]!, ctx.plan)
}
// Its own flex item / grid row (#5687): as wide and as tall as the button, never stretched.
const BUTTON_ITEM_STYLE = 'flex:0 0 auto;max-width:100%;align-self:flex-start;min-width:0'
// In a fixed-height column (#5687): its own row, no margin — the grid's gap spaces it (#5851).
const BUTTON_COLUMN_STYLE = 'flex:0 0 auto;max-width:100%;align-self:flex-start;min-width:0'
/**
 * A bounded horizontal split, with or without a button (#5687, #5878), gets `stackClass` (+ `-p`
 * on its panes, `-h` on a `hug` pane, `-g` on its button groups): the responsive renderer's
 * `stackedButtonCss` turns it into a column where it is stacked, so its buttons stay in view
 * and a short block keeps its content height. `''` otherwise — nothing changes.
 */
const stackName = computed(() => {
  const ctx = tierCtx.value
  if (!props.bounded || !viewHorizontal.value || !ctx || props.node.type !== 'split') return ''
  return stackClass(ctx.id, findPlanPath(ctx.plan.root, props.node) ?? [])
})
/** At band `t`, the first child of the run of buttons that child `j`'s buttons belong to. */
function runStart(j: number, t: number): number {
  let s = j
  while (s > 0 && paneHideTiers(s - 1).includes(t)) s--
  return s
}
/**
 * The buttons drawn just before child `i`'s pane, each hiding at every band it is not shown
 * there. Normally child `i`'s own buttons. In a stacked-split group (#5687, `stackName`),
 * every button whose run of consecutive buttons starts at child `i` at that band, so the
 * run is one group and shares a line.
 */
function childButtonItems(i: number): LayoutBlockButtonItem[] {
  const ctx = tierCtx.value
  if (!ctx || props.node.type !== 'split') return []
  const style = props.bounded && !viewHorizontal.value ? BUTTON_COLUMN_STYLE : BUTTON_ITEM_STYLE
  const last = stackName.value ? props.node.children.length - 1 : i
  const items: LayoutBlockButtonItem[] = []
  for (let j = i; j <= last; j++) {
    for (const b of childButtons(j)) {
      const home = b.tiers.filter(t => !stackName.value || runStart(j, t) === i)
      if (!home.length) continue
      items.push({ key: `b-${b.key}`, blockId: b.leaf.blockId, leaf: b.leaf, class: hideClasses(ctx.id, ctx.plan.tiers.filter(t => !home.includes(t))), style })
    }
  }
  return items
}
/** Child `i`'s button group classes (stacked split only): hidden where it shows no button. */
function childGroupClass(i: number): string {
  const ctx = tierCtx.value
  if (!stackName.value || !ctx) return ''
  const shown = childButtonItems(i).map(it => it.class ?? '')
  const empty = ctx.plan.tiers.filter(t => shown.every(c => c.split(' ').includes(`h-${ctx.id}-${t}`)))
  return [`${stackName.value}-g`, hideClasses(ctx.id, empty)].filter(Boolean).join(' ')
}
/** The wrapper's band classes: per-band grow (horizontal fill pane) + per-band hide. */
function viewChildClass(i: number): string {
  const ctx = tierCtx.value
  if (!usePlan.value || !ctx) return ''
  const grow = viewHorizontal.value && !hugAlongAxis.value[i] ? `g-${ctx.id}` : ''
  const stack = stackName.value ? `${stackName.value}-p` : ''
  const hug = stackName.value && stackedHug.value[i] ? `${stackName.value}-h` : ''
  return [grow, hideClasses(ctx.id, paneHideTiers(i)), stack, hug].filter(Boolean).join(' ')
}
/**
 * The stacked branch's pane at a given width (#5878, the full-screen editor): at most the box
 * (`max-h-full`), a `hug` pane its content height, a `fill` pane grows from its `minHeight` —
 * the published page's column. Without a given width: no style (the `min-h-72` floor).
 */
function stackPaneStyle(i: number): CSSProperties | undefined {
  if (!widthCtx.value) return undefined
  if (stackedHug.value[i]) return { flex: '0 0 auto' }
  return { flex: '1 0 auto', minHeight: `${Math.round(childSizings.value[i]?.minHeight ?? 0)}px` }
}
/** After mount: CSS already hides this pane at the measured tier → unmount its content. */
function hiddenNow(i: number): boolean {
  const tier = tierCtx.value?.tier
  return tier != null && paneHideTiers(i).includes(tier)
}

// --- FLIP reflow on structural change (#943) ------------------------------------
// When this split's children change (a pane detached, a block inserted), the splitter rebuilds
// the panes at their final sizes — so the survivors would JUMP into place. useLayoutFlip
// measures each direct pane before the change and tweens it back from its old box, with
// zero change to keys/sizing (purely a one-shot transform). Off for the collapse path,
// which owns its own flex-grow motion. `childKeys` is structure-derived so a survivor is
// matched to its old box across the rebuild.
const childKeys = computed(() => (props.node.type === 'split' ? siblingKeys(props.node.children) : []))
const flipEnabled = computed(() => props.node.type === 'split' && !inPlace.value)
const flipPanels = (): HTMLElement[] => {
  // The USplitter path attaches `groupRef`; the observer-free VIEW-mode grid path (#1178) does NOT
  // (binding `groupRef` there would re-arm the ResizeObserver #1178 removed) — so fall back to
  // `viewGridRef`, a plain element ref NOT fed to `useElementSize`, so FLIP also eases the view
  // panes apart on a structural change. useLayoutFlip measures via getBoundingClientRect (no RO),
  // so covering the view path adds no observer.
  const g = (unrefElement(groupRef) ?? unrefElement(viewGridRef)) as HTMLElement | null
  if (!g) return []
  // USplitter panes (reka SplitterPanels underneath) carry `data-panel`; stacked panes (own render path) carry `data-crouton-pane`.
  return Array.from(g.querySelectorAll<HTMLElement>(':scope > [data-panel], :scope > [data-crouton-pane]'))
}
useLayoutFlip({ enabled: flipEnabled, keys: childKeys, panels: flipPanels })

// --- In-place collapse: hand a collapsed child's space back to its siblings ---
// A child panel collapses when ITS WHOLE SUBTREE is collapsed (a half-collapsed
// split keeps its slot). We drive the splitter's collapsible panels through each pane
// slot's `collapse` / `expand` (see `PaneCollapseSync`) so the non-collapsed siblings
// reflow into the freed space without remounting the tree.
const childCollapsed = computed<boolean[]>(() => {
  const c = collapseCtx.value
  if (props.node.type !== 'split' || !inPlace.value || !c) return []
  return props.node.children.map(child => isSubtreeCollapsed(child, c.collapsedSet))
})
// The thin resting size a collapsed panel shrinks to (handle ≈ 46px → % of the
// group along its split axis), clamped so it never eats the whole group.
const collapsedPct = computed(() => {
  if (props.node.type !== 'split') return 0
  const basis = props.node.direction === 'horizontal' ? groupWidth.value : groupHeight.value
  if (!basis) return 6
  return Math.min(40, Math.max(2, (46 / basis) * 100))
})
/** The USplitter's in-place collapse input (null off the in-place path). */
const splitterCollapse = computed(() => {
  const c = collapseCtx.value
  return inPlace.value && c ? { collapsed: childCollapsed.value, pct: collapsedPct.value, style: c.style } : null
})

// WS6 #875 follow-up: the PANE's own collapse/expand animates, not just the handle.
// USplitter's panels are sized by inline `flex-grow`; the per-style transition class on
// the panel (set via the item's `class` whenever an in-place style is active) tweens the
// shrink in BOTH directions, and siblings reflow into the freed space as their grow
// rebalances. A renderless `PaneCollapseSync` inside each pane slot drives that panel's
// `collapse()` / `expand()` so a fully-collapsed subtree hands its slot back to its siblings.
const PaneCollapseSync = defineComponent({
  name: 'PaneCollapseSync',
  props: {
    want: { type: Boolean, default: undefined },
    collapsed: { type: Boolean, required: true },
    collapse: { type: Function as PropType<() => void>, required: true },
    expand: { type: Function as PropType<() => void>, required: true },
  },
  setup(p) {
    const sync = () => {
      const a = collapseAction(p.want, p.collapsed)
      if (a === 'collapse') p.collapse()
      else if (a === 'expand') p.expand()
    }
    // The panel registers with its group in ITS onMounted, which runs after this child's → defer.
    onMounted(() => nextTick(sync))
    // Only a change in the WANTED state syncs. `collapsed` is read inside `sync`, never watched —
    // so a pane the user drags shut in interactive mode is left alone.
    watch(() => p.want, sync, { flush: 'post' })
    return () => null
  },
})
</script>

<template>
  <!-- Leaf — its wrapper is a CSS container (intrinsic responsiveness, WS5 #874):
       the block reflows to ITS OWN pane width via `@container`, independent of the
       viewport. Every pane is its own container, so this composes recursively. -->
  <div
    v-if="node.type === 'leaf'"
    class="croutonpane w-full"
    :class="[leafWrapperClass, coverLeaf && 'pointer-events-none select-none', selfPad]"
    :inert="coverLeaf"
  >
    <!-- Collapsed in place (WS6 #875): the block becomes its style's resting handle,
         in its own pane slot, click-to-expand. -->
    <CroutonLayoutCollapseHandle
      v-if="leafCollapsed && collapseCtx"
      :key="collapseCtx.style"
      :collapse-style="collapseCtx.style"
      :block-id="node.blockId"
      @expand="collapseCtx.expand(node.blockId)"
    />
    <!-- Admin (`interactive`): fill the pane + scroll internally. Page
         (`!interactive`, #983): content-height, no internal scrollbar — the block
         sizes to its content so the page flows and the frame scrolls as one.
         Bounded (#5222): fill the pane + scroll, like admin. -->
    <component
      :is="componentName"
      v-else-if="componentName"
      v-bind="{ ...safeConfig, ...binding.props, ...binding.on }"
      :class="leafBlockClass"
    />
    <div
      v-else
      class="h-full w-full flex items-center justify-center p-4 text-sm text-error text-center"
    >
      {{ t('layout.block.unknownBlock') }}&nbsp;<code>{{ node.blockId }}</code>
    </div>
  </div>

  <!-- Nested sub-layout (an app that is itself a layout, WS2 #871) → recurse.
       Also a container so the sub-layout reflows to its own pane (intrinsic, WS5).
       Read-only here; persisting a nested resize is part of nested authoring (WS4). -->
  <div
    v-else-if="node.type === 'nested'"
    class="croutonpane w-full"
    :class="[fill ? 'h-full' : '', selfPad]"
  >
    <CroutonLayoutRenderer
      :node="node.layout.root"
      :interactive="interactive"
      :bounded="bounded"
    />
  </div>

  <!-- Ordered FIRST among the split branches: a page render must never fall into the
       admin STACKED / HUG flex layouts below — those fill a frame (`h-full`, `flex:1 1 0`),
       and on a frameless page WebKit sizes a `flex:1 1 0` column item to its basis, ZERO
       (a form vanished on iOS, #2490), where Chromium sizes it to content. -->
  <!-- Split, VIEW mode (#1178, #2567) — a read-only render (`interactive=false`: a served
       page / Preview) has nothing to drag, so it is laid out from the declared sizing contract
       with ZERO ResizeObserver and NO generated CSS (see `viewGridStyle` / `viewChildStyle`):
       a horizontal split is a wrapping flex row that stacks at its soft floor via the inline
       `--stack-at` variable; a vertical split is a content-flow grid. No USplitter
       (its observer flooded the console). Excludes in-place-collapse (still USplitter).
       Under a published responsive renderer (#4866) the per-size values are tier classes
       + inline `--g/--s/--r-<t>` vars, and folded panes' wrappers carry per-tier hide classes. -->
  <!-- Split with a button at a GIVEN width (#5689), view mode (« Aperçu »): per child its
       buttons or its pane, never both — no band plan, plain inline styles, `bounded` on. -->
  <LayoutWidthSplit
    v-else-if="viewWidthSplit"
    ref="viewGridRef"
    :class="selfPad"
    :grid-style="widthGridStyle"
    :entries="widthEntries"
    :interactive="false"
    @layout-change="relayLayout"
  />

  <div
    v-else-if="viewSplit"
    ref="viewGridRef"
    class="croutonviewgrid"
    :class="[viewGridClass, selfPad]"
    :style="viewGridStyle"
  >
    <!-- A block drawn as a button at some bands (#5687): its own item just before its
         pane — not a `croutonpane`, no `data-crouton-pane` (FLIP matches panes by position). -->
    <template
      v-for="(child, i) in node.children"
      :key="i"
    >
      <LayoutBlockButton
        :items="childButtonItems(i)"
        :group="childGroupClass(i)"
      />
      <div
        data-crouton-pane
        class="croutonpane min-h-0 min-w-0 overflow-hidden"
        :class="viewChildClass(i)"
        :style="viewChildStyle(i)"
      >
        <CroutonLayoutRenderer
          v-if="!hiddenNow(i)"
          :node="child"
          :interactive="false"
          :bounded="bounded"
          @layout-change="relayLayout"
        />
      </div>
    </template>
  </div>

  <!-- Split, MEASURED wrapper (#3771) — the stacked / hug / USplitter branches all sit inside
       this one `<div>`, which is what `useElementSize` measures (`measureRef`). Switching
       between the branches never changes the measured element, so the width never resets to
       0 mid-switch (that reset made a phone stack ↔ splitter loop forever, #3753). -->
  <div
    v-else-if="node.type === 'split'"
    ref="measureRef"
    class="h-full w-full"
    :class="selfPad"
  >
    <!-- Split, STACKED — too narrow to fit side-by-side, so the columns reflow to a
         full-width vertical stack (responsive reflow, #852 follow-up). The wrapper keeps
         measuring: widen past the fit threshold and it flips back to the USplitter below.
         No resize handles (you don't drag stacked panes). -->
    <!-- Split with a button at a GIVEN width (#5689), full-screen editor: the same drawing
         as the view-mode branch above, inside the measured wrapper; its panes stay editable. -->
    <LayoutWidthSplit
      v-if="widthSplit"
      ref="viewGridRef"
      :grid-style="widthGridStyle"
      :entries="widthEntries"
      :interactive="interactive"
      @layout-change="relayLayout"
    />

    <div
      v-else-if="shouldStack"
      ref="groupRef"
      class="flex h-full w-full flex-col gap-(--ui-layout-gap) overflow-y-auto"
    >
      <div
        v-for="(child, i) in node.children"
        :key="i"
        data-crouton-pane
        class="croutonpane w-full shrink-0"
        :class="widthCtx ? 'max-h-full overflow-auto' : { 'min-h-72': !stackedHug[i] }"
        :style="stackPaneStyle(i)"
      >
        <CroutonLayoutRenderer
          :node="child"
          :interactive="interactive"
          :bounded="bounded"
          @layout-change="relayLayout"
        />
      </div>
    </div>

    <!-- Split with a HUG pane (#986 UI half) — a pane whose declared sizing along the
         split axis is `hug` sizes to its content (`flex:0 0 auto`); `fill` siblings share
         the rest. A plain flex layout (no splitter — you don't drag against a content
         -sized bar). The wrapper keeps measuring the width. -->
    <div
      v-else-if="hasHug"
      ref="groupRef"
      class="flex h-full w-full gap-(--ui-layout-gap)"
      :class="node.direction === 'horizontal' ? 'flex-row overflow-x-auto' : 'flex-col overflow-y-auto'"
    >
      <div
        v-for="(child, i) in node.children"
        :key="i"
        data-crouton-pane
        class="croutonpane min-h-0 min-w-0"
        :style="hugPaneStyle(hugAlongAxis[i]!, node.direction, childSizings[i]!.minHeight)"
      >
        <CroutonLayoutRenderer
          :node="child"
          :interactive="interactive"
          :bounded="bounded"
          @layout-change="relayLayout"
        />
      </div>
    </div>

    <!-- Split — USplitter (interactive, and view-only in-place collapse). Handles are
         invisible (space kept) + disabled when `!interactive`, one gap wide. -->
    <USplitter
      v-else
      ref="groupRef"
      :orientation="node.direction"
      :items="rendererSplitterItems(node, panelMin, splitterCollapse)"
      :disabled="!interactive"
      class="h-full w-full"
      :ui="{ handle: rendererHandleClass(node.direction, interactive) }"
      @layout="onLayout"
    >
      <template #pane="{ index, collapsed, collapse, expand, resize }">
        <PaneResize
          :index="index"
          :resize="resize"
        />
        <PaneCollapseSync
          v-if="inPlace"
          :want="childCollapsed[index]"
          :collapsed="collapsed"
          :collapse="collapse"
          :expand="expand"
        />
        <CroutonLayoutRenderer
          :node="node.children[index]!"
          :interactive="interactive"
          :bounded="bounded"
          @layout-change="relayLayout"
        />
      </template>
    </USplitter>
  </div>
</template>

<style scoped>
/* Intrinsic responsiveness (WS5 #874): each pane is a query container, so a
   block sizes to its own pane width (`@container (min-width: …)`) rather than the
   viewport. `inline-size` constrains only the inline axis — height still flows,
   so `h-full` panes are unaffected. Recursive: every nested pane re-establishes
   its own container, so reflow holds at any depth. */
.croutonpane {
  container-type: inline-size;
  container-name: pane;
}

/* WS6 #875 follow-up — the pane's own collapse/expand motion, one curve per style
   (armed only while `animating`, so interactive divider drags stay snappy). USplitter
   sizes the panel via inline `flex-grow`; transitioning it tweens the shrink and the
   siblings reflowing into the freed space. The collapse *handle* adds its signature
   in-pane motion on top — together the four styles read distinctly.
   `:deep()` because the panels render inside USplitter's template, so they don't carry
   this component's scope attribute (USplitter's root does). */
:deep(.mq-co-spring-drawer)  { transition: flex-grow .52s cubic-bezier(.34, 1.56, .64, 1); }   /* overshoot — springs shut */
:deep(.mq-co-crt-power-down) { transition: flex-grow .30s cubic-bezier(.85, 0, .97, .27); }     /* snappy — powers off */
:deep(.mq-co-iris-portal)    { transition: flex-grow .46s cubic-bezier(.65, 0, .35, 1); }       /* smooth iris */
@media (prefers-reduced-motion: reduce) {
  :deep(.mq-co-spring-drawer), :deep(.mq-co-crt-power-down), :deep(.mq-co-iris-portal) { transition: none; }
}
</style>
