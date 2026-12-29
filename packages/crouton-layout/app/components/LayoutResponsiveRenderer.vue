<script setup lang="ts">
/**
 * CroutonLayoutResponsiveRenderer — renders a `LayoutTree` *with its authored
 * breakpoints applied* (WS5, #874). The explicit layer on top of the plain
 * `CroutonLayoutRenderer`:
 *
 *  - resolves the tree at a container width (measured from this element, or a
 *    simulated `width` for the breakpoint-authoring frame),
 *  - renders the resolved arrangement minus collapsed panes,
 *  - shows the collapsed panes as a gutter rail of tabs (→ "collapse a pane to a
 *    gutter tab"), and
 *  - provides the active breakpoint's per-block widget variants to the renderer
 *    (only when measuring itself in interactive mode — empty in the editor frame and
 *    on the published path in 1a).
 *
 * The *intrinsic* layer (each pane reflowing to its own width via `@container`)
 * lives in `CroutonLayoutRenderer`'s CSS and needs nothing here — the two
 * compose: this picks the arrangement; the renderer reflows within each pane.
 *
 * PUBLISHED path (#4866): with `interactive=false` and no `width`, nothing is measured
 * before drawing. The band plan (`planLayoutTiers`) is rendered ONCE — the server sends
 * every band at once: this host is a container named from `useId()` (inline
 * `container: <id> / inline-size`) and its first child is one `<style>` from
 * `layoutBandCss` (numbers + id only, #5576) that switches the id-scoped classes per band,
 * so the right arrangement shows before any script runs. A marked tree
 * (`exactBreakpoints`) changes at its exact widths. The host's one `useElementSize` only
 * unmounts panes the CSS already hides, after mount.
 *
 * PAGE PANEL (#5015): with `tree.foldedOpen === 'page'` and no `width` (published or view
 * mode, never the editor frame), a folded pane opens in the page-level `CroutonPanel`
 * with a `'block'` entry in `useCrouton()`'s stack instead of the in-box drawer. Both
 * open paths (`openAt`, measured; `openFold`, published) go through `showLeaf`. A block
 * button (#5688) always opens over the page on the published path, whatever `foldedOpen`
 * says (`openButton`, provided under `LAYOUT_BUTTON_OPEN_KEY`; null off that path).
 *
 * LAYOUT GAP (#5851): the outermost layout has `p-(--ui-layout-gap)` once — on the container
 * wrapper (CSS path), or on a wrapper around the measured / in-place renderer (given width) —
 * and provides `LAYOUT_PADDED_KEY` so nothing below pads again. The gap in px (`gapPx`) is read
 * from that wrapper's `padding-left` (`readLayoutGap`), 12 before mount, and provided under
 * `LAYOUT_GAP_PX_KEY` so the splitters count one gap per handle (step 11b).
 */
import { computed, nextTick, onMounted, provide, ref, shallowRef, toRef, useId, watch } from 'vue'
import { useElementSize, createReusableTemplate } from '@vueuse/core'
import type { CollapsedPane, PlanFold } from '../utils/layout-responsive'
import type { LayoutCollapseEdge, LayoutLeaf, LayoutNode, LayoutSplit, LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { DEFAULT_COLLAPSE_RECIPE, isInPlaceCollapse } from '@fyit/crouton-core/app/types/layout'
import { awayTiers, bandAt, findPlanPath, foldedLeaves, hasButtonAt, hideClasses, hoistedButtons, isSubtreeAway, isSubtreeCollapsed, layoutBandCss, nodeWidthsAt, normalizeCollapseStyle, planLayoutTiers, splitStackAt, stackedButtonCss, widthBandPlan } from '../utils/layout-responsive'
import { deriveSizing } from '../utils/layout-viability'
import LayoutBlockButton, { type LayoutBlockButtonItem } from './LayoutBlockButton.vue'
import { LAYOUT_GAP_FALLBACK, LAYOUT_GAP_PX_KEY, LAYOUT_PADDED_KEY, readLayoutGap } from '../utils/layout-gap'
import { collectLayoutStores } from '@fyit/crouton-core/app/utils/layout-stores'
import { withDefaultSource, withDefaultSources } from '../utils/layout-sources'
import { injectLayoutStoreScope, provideLayoutStoreScope } from '../composables/useLayoutStoreScope'
import { useLayoutLeafBinding } from '../composables/useLayoutLeafBinding'
import { useBlockPanelEntry } from '../composables/useBlockPanelEntry'
import { findNodePath, type NodePath } from '../utils/layout-edit'
import { useCroutonLayoutResponsive, LAYOUT_VARIANTS_KEY, LAYOUT_COLLAPSE_KEY, LAYOUT_CONTAINER_WIDTH_KEY, LAYOUT_TIER_PLAN_KEY, LAYOUT_INERT_BLOCKS_KEY, LAYOUT_WIDTH_BUTTONS_KEY, LAYOUT_BUTTON_OPEN_KEY, type LayoutWidthButtonsContext } from '../composables/useCroutonLayoutResponsive'

const props = withDefaults(
  defineProps<{
    tree: LayoutTree
    /** Simulate a container width (px) instead of measuring — for the device frame. */
    width?: number
    /**
     * Forwarded to `CroutonLayoutRenderer`: `false` = VIEW mode (no draggable
     * splitter — a served layout, not an authoring surface). Default `true`
     * keeps the breakpoint-author / editor behaviour. (#937)
     */
    interactive?: boolean
    /**
     * Forwarded to `CroutonLayoutRenderer` (#5222): the host is a fixed-height box
     * (crouton-pages `PaneBlock`), so the view render fills it and each pane's block
     * scrolls inside its pane instead of growing past the box. Default `false`.
     */
    bounded?: boolean
    /**
     * Editor frame (#5468): block content is drawn but takes no tap/scroll/focus — `inert` +
     * `pointer-events-none select-none` on each leaf; rails, splitter handles and the in-place
     * handle stay live. Default `false`.
     */
    inertBlocks?: boolean
  }>(),
  { interactive: true, bounded: false, inertBlocks: false },
)

const emit = defineEmits<{
  /** A collapsed pane (gutter tab or in-place handle) was clicked — host may expand it. */
  expand: [blockId: string]
  /**
   * A splitter was dragged (WS5 #874 follow-up — "resize → breakpoint"). We translate
   * the resized split *node* to its `NodePath` within the resolved root and bubble that
   * up, so the author (which resolves the same tree at the same width) can apply the new
   * sizes onto a structurally-identical root and snapshot them onto a breakpoint here.
   */
  layoutChange: [path: NodePath, sizes: number[]]
}>()

function onInnerLayout(node: LayoutSplit, sizes: number[]) {
  const path = findNodePath(resolved.value.root, node)
  if (path) emit('layoutChange', path, sizes)
}

const hostRef = ref<HTMLElement | null>(null)
const { width: measured } = useElementSize(hostRef)
const effectiveWidth = computed(() => (props.width !== undefined ? props.width : measured.value))

const { resolved, visibleRoot, collapsedPanes, variants, activeBreakpoint } = useCroutonLayoutResponsive(
  toRef(props, 'tree'),
  effectiveWidth,
)

// The CSS (published) path — a setup-time constant on purpose: a host never flips a mounted
// renderer between editor and published mode, and a constant keeps the server and the
// browser on the same branch (no hydration mismatch).
const cssPath = !props.interactive && props.width === undefined
const plan = computed(() => planLayoutTiers(props.tree))
// This host's container name (#5576): same on server and client (`useId`), cleaned to
// letters, digits and `-`; the `cl` prefix makes it start with a letter and never a
// reserved name (`none`/`and`/`not`/`or`).
const cqId = `cl${(useId() ?? '').replace(/[^A-Za-z0-9-]/g, '')}`
// Bounded (#5687, #5878): a stacked split keeps its buttons in view and a `hug` block its
// content height — its rules ride in the same tag. Read from the plan root's wrapper, which
// is then a container (`''` → no change: no horizontal split).
const stackCss = computed(() => (props.bounded
  ? stackedButtonCss(
      cqId,
      plan.value,
      (s, t) => splitStackAt(s, plan.value.collapsed[t] ?? [], overlayBlocks.value),
      n => deriveSizing(n, overlayBlocks.value).height === 'hug',
    )
  : ''))
const bandCss = computed(() => layoutBandCss(cqId, plan.value.tiers) + stackCss.value)
// The layout gap (#5851): this layout has the padding, nothing below pads again.
provide(LAYOUT_PADDED_KEY, true)
/** The padded wrapper of the measured / in-place renderer (given width). */
const paddedRef = ref<HTMLElement | null>(null)
/** The padded container wrapper (CSS path). */
const cssWrapperRef = ref<HTMLElement | null>(null)
/** The gap in px, read from the padded wrapper's `padding-left` — 12 before mount. */
const gapPx = ref(LAYOUT_GAP_FALLBACK)
// The splitters below count one gap per handle in their floors (step 11b).
provide(LAYOUT_GAP_PX_KEY, gapPx)
function readGap() {
  const el = paddedRef.value ?? cssWrapperRef.value
  if (el) gapPx.value = readLayoutGap(el)
}
const mounted = ref(false)
onMounted(() => {
  mounted.value = true
  readGap()
})
// Read again when the width changes, so a theme switch is picked up.
watch([measured, effectiveWidth], () => nextTick(readGap))
// The measured band, only after mount (width 0 = unknown → every pane stays mounted).
// It never decides what is drawn — the CSS does; this only unmounts what CSS hides.
const currentTier = computed<number | null>(() =>
  cssPath && mounted.value && measured.value > 0 ? bandAt(plan.value.tiers, measured.value) : null,
)

// No per-size widget variants yet (1a): empty on the CSS path AND with a simulated `width`
// (the editor's frame, #4853) — saved `variants` stay in the data. Only a self-measuring
// interactive renderer still provides them.
const activeVariants = computed<Record<string, string>>(() => (cssPath || props.width !== undefined ? {} : variants.value))
provide(LAYOUT_VARIANTS_KEY, activeVariants)
provide(LAYOUT_TIER_PLAN_KEY, computed(() => (cssPath ? { plan: plan.value, tier: currentTier.value, id: cqId } : null)))
// The known container width → the recursive renderer falls back to it when its own
// ResizeObserver reads 0 (transform-scaled device frame), so min-width + auto-stack hold.
// The inner width (#5851): the box minus its two paddings.
provide(LAYOUT_CONTAINER_WIDTH_KEY, computed(() => Math.max(0, effectiveWidth.value - 2 * gapPx.value)))
provide(LAYOUT_INERT_BLOCKS_KEY, toRef(props, 'inertBlocks'))

// --- Buttons at a given `width` (#5689) -----------------------------------------
// The editors' frame: the width is known, so a block that is a button there is drawn as one
// from that width's own list — no band plan, no container queries. Null only when there is
// no `width`. Without a button `buttons` is empty, so no button is drawn, but the widths tell
// a bounded split whether it is stacked (#5878).
const widthHasButtons = computed(() => props.width !== undefined && hasButtonAt(resolved.value.root, resolved.value))
const widthButtons = computed<LayoutWidthButtonsContext | null>(() => {
  const root = visibleRoot.value
  if (props.width === undefined || !root) return null
  const r = resolved.value
  return { buttons: [...r.buttons], collapsed: [...r.collapsed], widths: nodeWidthsAt(root, effectiveWidth.value, r, overlayBlocks.value, gapPx.value) }
})
provide(LAYOUT_WIDTH_BUTTONS_KEY, widthButtons)
// The whole layout is buttons at this width (incl. a one-block layout): one wrapping row.
const widthRootAway = computed(() => {
  const root = visibleRoot.value
  return !!root && widthHasButtons.value && isSubtreeAway(root, new Set(resolved.value.collapsed), new Set(resolved.value.buttons))
})
const widthRootItems = computed<LayoutBlockButtonItem[]>(() => (widthRootAway.value && visibleRoot.value
  ? hoistedButtons(visibleRoot.value, widthBandPlan(resolved.value)).map(b => ({ key: `w-${b.key}`, blockId: b.leaf.blockId, inert: props.inertBlocks }))
  : []))

const collapseStyle = computed(() => normalizeCollapseStyle(resolved.value.collapseStyle))
// On the CSS path in-place styles are drawn as gutter tabs (#4772 Do 3) — and so they are at
// a given width with a button there (#5689), as on the published page.
const inPlace = computed(() => !cssPath && !widthHasButtons.value && isInPlaceCollapse(collapseStyle.value))

// Expand = OVERLAY DRAWER (#873/#875 follow-up). Clicking a collapsed pane (gutter tab or
// in-place handle) peeks it as an overlay sliding over the content — the collapsed zone
// stays put, and a clear close affordance slides it back. Makes "what happened on click"
// obvious, instead of the old silent reflow.
//
// The drawer opens the folded LEAF (#4772), not just its block id — so two panes of the
// same block open with their own config, variant and store binding. `foldedLeafList[i]`
// is the leaf behind `collapsedPanes[i]` (same walk, same order).
const foldedLeafList = computed(() => foldedLeaves(resolved.value.root, resolved.value.collapsed))
const openLeaf = shallowRef<LayoutLeaf | null>(null)
// Latched for the exit motion + title: kept through `close()` so the drawer slides back
// to the edge it came from (#852) instead of flipping to the default as it closes.
const openPane = shallowRef<CollapsedPane | null>(null)
// The open leaf's path in the root it came from — used to re-find it when a width change
// swaps every leaf object (a checkpoint's saved `root` copy, `resolveLayoutAtWidth`).
let openKey: string | null = null
// What opened the CSS-path leaf (#5688): a fold tab or a block button — the tier
// close-watch checks the matching plan list.
let openFrom: 'fold' | 'button' | null = null
const overlayEdge = ref<LayoutCollapseEdge>('right')

// Page mode (#5015): the layout opens its folds over the whole page — never in the editor
// frame (`width` set), whose full-screen host must keep its own Esc.
const { t } = useT()
const pageMode = computed(() => props.tree.foldedOpen === 'page' && props.width === undefined)
// This renderer's `'block'` entry in the panel stack (#5532: shared with CroutonLayoutBlockPanel).
const {
  panelId,
  panelEntry,
  panelOpen,
  panelLevel,
  openEntry,
  close: closeEntry,
  onAfterLeave: onEntryAfterLeave,
} = useBlockPanelEntry()
const panelExpanded = ref(false)

function pathKey(leaf: LayoutLeaf): string | null {
  const p = findPlanPath(resolved.value.root, leaf)
  return p ? p.join('.') : null
}
/**
 * The one open step both paths share (measured `openAt`, published `openFold`): point the
 * drawer at `leaf`, then — when `page` (default: page mode; a block button forces it on the
 * published path, #5688) — open (or reuse) the page panel's stack entry.
 */
function showLeaf(leaf: LayoutLeaf, pane: CollapsedPane, key: string | null, page = pageMode.value) {
  overlayEdge.value = pane.recipe.edge ?? 'right'
  openPane.value = pane
  openLeaf.value = leaf
  openKey = key
  emit('expand', leaf.blockId)
  if (!page) {
    // An old panel id (a button's panel still open) would hide the in-box drawer: clear it.
    if (panelId.value) onEntryAfterLeave()
    return
  }
  // A panel already open (another tab tapped meanwhile) keeps its entry; only the leaf swaps.
  if (panelId.value && panelEntry.value?.isOpen) return
  panelExpanded.value = false
  // A stale id is dropped first. `null` = the stack is full → the in-box drawer opens
  // instead (today's behaviour).
  openEntry(pane.label || blockName(leaf.blockId))
}
function openAt(i: number) {
  const pane = collapsedPanes.value[i]
  const leaf = foldedLeafList.value[i]
  if (!pane || !leaf) return
  openFrom = 'fold'
  showLeaf(leaf, pane, pathKey(leaf))
}
/** A rail tab was clicked: `i` indexes `collapsedPanes` (and `foldedLeafList`). */
function peek(i: number) { openAt(i) }
function close() {
  openLeaf.value = null
  openKey = null
  openFrom = null
  closeEntry()
}
// The drawer takes focus when it opens so Esc reaches it (#4853). Esc is handled on the
// drawer itself and STOPPED there — both editor hosts close/discard on a window-level Esc,
// so a window listener here would throw away the user's edits along with the drawer.
const drawerRef = ref<HTMLElement | null>(null)
watch(openLeaf, (l) => {
  // Page mode: the page panel handles its own focus (and `drawerRef` is null there).
  if (l && !panelId.value) nextTick(() => drawerRef.value?.focus())
})
// In-place handles (`CroutonLayoutCollapseHandle`) still hand over a block id: open the
// first folded leaf whose pane id or block id matches. Two panes of the SAME block folded
// in place stay ambiguous here (the handle passes `node.blockId`) — out of scope for #4772.
function expandById(blockId: string) {
  const i = foldedLeafList.value.findIndex(l => l.id === blockId || l.blockId === blockId)
  if (i >= 0) openAt(i)
  else emit('expand', blockId)
}

// Collapsed panes grouped by the edge their recipe tucks them to → the four edge rails.
// `gutter-tabs` is no longer a single right rail: each pane leaves to its own edge with its
// own affordance (tab / button / dot). The four rails reserve space, so the visible content
// reflows inside them (never overlapped). Each entry carries its index into `collapsedPanes`.
function panesOnEdge(edge: LayoutCollapseEdge) {
  return collapsedPanes.value.map((pane, i) => ({ pane, i })).filter(e => e.pane.recipe.edge === edge)
}

// One tuck-affordance chip (tab / button / dot), reused in all four edge rails.
const [DefineTuck, ReuseTuck] = createReusableTemplate<{ pane: CollapsedPane, pick: () => void, extraClass?: string }>()

// --- CSS-path rails (#4866) ---------------------------------------------------
// Every leaf that folds at SOME band gets a tab, always in the DOM; each tab hides at the
// bands it isn't folded at. A rail hides only where ALL its tabs hide (intersection).
function foldPane(fold: PlanFold): CollapsedPane {
  return { blockId: fold.leaf.blockId, ...(fold.label ? { label: fold.label } : {}), recipe: fold.recipe }
}
function tabHideTiers(fold: PlanFold): number[] {
  return plan.value.tiers.filter(t => !fold.tiers.includes(t))
}
function foldsOnEdge(edge: LayoutCollapseEdge) {
  return plan.value.folds.map((fold, fi) => ({ fold, fi })).filter(e => e.fold.recipe.edge === edge)
}
function railHideClass(edge: LayoutCollapseEdge): string {
  const list = foldsOnEdge(edge)
  return hideClasses(cqId, plan.value.tiers.filter(t => list.every(e => tabHideTiers(e.fold).includes(t))))
}
// Bands at which the WHOLE layout is folded (no parent pane wrapper to hide).
const wholeFoldedTiers = computed<number[]>(() =>
  plan.value.tiers.filter(t => isSubtreeCollapsed(plan.value.root, new Set(plan.value.collapsed[t]))),
)
// Bands at which the whole layout is away — folded or all buttons (#5687): the content
// wrapper hides there, and the root's buttons show in one wrapping row instead.
const rootAwayTiers = computed<number[]>(() => awayTiers(plan.value.root, plan.value))
const contentHidden = computed(() => currentTier.value != null && rootAwayTiers.value.includes(currentTier.value))
const rootButtons = computed(() => (cssPath ? hoistedButtons(plan.value.root, plan.value) : []))
const buttonRowClass = computed(() =>
  hideClasses(cqId, plan.value.tiers.filter(t => !rootButtons.value.some(b => b.tiers.includes(t)))),
)
const rootButtonItems = computed<LayoutBlockButtonItem[]>(() => rootButtons.value.map(b => ({
  key: b.key,
  blockId: b.leaf.blockId,
  leaf: b.leaf,
  class: hideClasses(cqId, plan.value.tiers.filter(t => !b.tiers.includes(t))),
})))

// --- One rail skeleton for both paths ------------------------------------------
/** One tab in a rail: its pane, what a click does, and (CSS path) its per-tier hide classes. */
interface RailEntry { key: string, pane: CollapsedPane, pick: () => void, extraClass: string }
function railEntries(edge: LayoutCollapseEdge): RailEntry[] {
  if (cssPath) {
    return foldsOnEdge(edge).map(({ fold, fi }) => ({
      key: fold.key,
      pane: foldPane(fold),
      pick: () => openFold(fi),
      extraClass: hideClasses(cqId, tabHideTiers(fold)),
    }))
  }
  return panesOnEdge(edge).map(({ pane, i }) => ({ key: `${pane.blockId}-${i}`, pane, pick: () => peek(i), extraClass: '' }))
}
const RAIL_CLASS: Record<LayoutCollapseEdge, string> = {
  top: 'flex shrink-0 flex-wrap items-center justify-center gap-1.5 border-b border-default bg-elevated/50 p-1.5',
  bottom: 'flex shrink-0 flex-wrap items-center justify-center gap-1.5 border-t border-default bg-elevated/50 p-1.5',
  left: 'flex shrink-0 flex-col items-center justify-center gap-1.5 border-r border-default bg-elevated/50 p-1.5',
  right: 'flex shrink-0 flex-col items-center justify-center gap-1.5 border-l border-default bg-elevated/50 p-1.5',
}
function railClass(edge: LayoutCollapseEdge): string {
  return cssPath ? `${RAIL_CLASS[edge]} ${railHideClass(edge)}` : RAIL_CLASS[edge]
}
const [DefineRail, ReuseRail] = createReusableTemplate<{ edge: LayoutCollapseEdge }>()

const TUCK_CLASS: Record<string, string> = {
  tab: 'rounded-md border border-default bg-default px-2 py-1.5',
  button: 'rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-primary',
  dot: 'size-8 justify-center rounded-full border border-default bg-default p-0',
}
function tuckTitle(pane: CollapsedPane): string {
  return t('layout.editor.expandBlock', { name: pane.label || pane.blockId })
}

// The "Every pane is tucked" message: CSS path → present when the layout is wholly folded at
// some tier, hidden at every other tier; measured path → when nothing is visible.
const showMessage = computed(() => (cssPath ? wholeFoldedTiers.value.length > 0 : !visibleRoot.value))
const messageClass = computed(() => (cssPath ? hideClasses(cqId, plan.value.tiers.filter(t => !wholeFoldedTiers.value.includes(t))) : ''))

// Store scope (#3650): reuse one above, else provide our own from the whole tree (so the
// tree's `sources` options apply) — the `CroutonLayoutRenderer` below then finds it, and
// the drawer's leaf binds to the same store copy as the panes. Leaves with no `source` read
// their block's declared default (#5206), both in the store list and the drawer's binding.
// Render the peeked block DIRECTLY (not via CroutonLayoutRenderer) so it shows its real
// content: the in-place collapse context provided above would otherwise leak in and draw
// the collapsed *handle* again inside the drawer.
const { blocks: overlayBlocks, resolveComponentName: resolveOverlayComponent, sanitizeConfig: sanitizeOverlayConfig, getBlock } = useCroutonLayoutBlocks()
const storeScope = injectLayoutStoreScope() ?? provideLayoutStoreScope(collectLayoutStores(withDefaultSources(props.tree, overlayBlocks.value)))
const EMPTY_LEAF: LayoutLeaf = { type: 'leaf', blockId: '' }
const binding = useLayoutLeafBinding(
  computed<LayoutNode>(() => (openLeaf.value ? withDefaultSource(openLeaf.value, overlayBlocks.value) : EMPTY_LEAF)),
  storeScope,
)

/** A block's registry name, else its id (the page panel's title). */
function blockName(blockId: string): string {
  return getBlock?.(blockId)?.name || blockId
}
const overlayComponent = computed(() => (openLeaf.value ? resolveOverlayComponent(openLeaf.value.blockId) : null))
const overlayConfig = computed<Record<string, unknown>>(() => {
  const leaf = openLeaf.value
  if (!leaf) return {}
  const config = sanitizeOverlayConfig(leaf.blockId, leaf.config)
  const variant = activeVariants.value[leaf.blockId]
  // Same merge as `CroutonLayoutRenderer`'s `safeConfig`: the active variant wins.
  return variant ? { ...config, variant } : config
})
const overlayProps = computed(() => ({ ...overlayConfig.value, ...binding.value.props, ...binding.value.on }))

// Width changed: keep the drawer on the same pane while it is still folded, re-pointing
// to the new leaf object when a checkpoint copy swapped it; close once it unfolds.
watch([foldedLeafList, () => resolved.value.root], ([list]) => {
  // CSS path: the drawer holds a `plan.root` leaf — never compare it to the measured list.
  if (cssPath) return
  const cur = openLeaf.value
  if (!cur) return
  if (list.includes(cur)) return
  let i = list.findIndex(l => pathKey(l) === openKey && l.blockId === cur.blockId && (l.id ?? null) === (cur.id ?? null))
  if (i < 0 && cur.id) {
    i = list.findIndex(l => l.id === cur.id)
    if (i >= 0) openKey = pathKey(list[i]!)
  }
  if (i < 0) return close()
  openLeaf.value = list[i]!
  openPane.value = collapsedPanes.value[i] ?? openPane.value
})

// CSS path (#4772 Do 4): a tab opens its `PlanFold.leaf` (by reference — `plan.root` is the
// tree's own root); the drawer closes once the measured tier no longer folds it.
function openFold(fi: number) {
  const f = plan.value.folds[fi]
  if (!f) return
  openFrom = 'fold'
  showLeaf(f.leaf, foldPane(f), f.key)
}
// A block button (#5688): open its leaf (the plan's own object) over the page, from the
// right, titled with the registry name (no `label` → `blockName`).
function openButton(leaf: LayoutLeaf) {
  openFrom = 'button'
  showLeaf(
    leaf,
    { blockId: leaf.blockId, recipe: { ...DEFAULT_COLLAPSE_RECIPE, edge: 'right' } },
    (findPlanPath(plan.value.root, leaf) ?? []).join('.'),
    props.width === undefined,
  )
}
provide(LAYOUT_BUTTON_OPEN_KEY, computed(() => (cssPath ? openButton : null)))
watch([currentTier, plan], ([t, p]) => {
  if (!cssPath || !openLeaf.value || t == null) return
  if (openFrom === 'button') {
    // Stays open while the band still shows it as a button; closes once drawn or folded.
    const b = p.buttons.find(x => x.leaf === openLeaf.value)
    if (!b || !b.tiers.includes(t)) close()
    return
  }
  const f = p.folds.find(x => x.leaf === openLeaf.value)
  if (!f || !f.tiers.includes(t)) close()
})

// Provide the in-place collapse context to the recursive renderer — only when an
// in-place style is active, so the gutter-tabs path is untouched. `expand` opens the drawer.
provide(LAYOUT_COLLAPSE_KEY, computed(() =>
  inPlace.value
    ? { collapsedSet: new Set(resolved.value.collapsed), style: collapseStyle.value, expand: expandById }
    : null,
))

// The peek drawer's resting position + slide direction, by the pane's tuck edge.
const overlayPlacement = computed(() => ({
  left: 'inset-y-0 left-0 w-[min(440px,88%)] border-r border-default',
  right: 'inset-y-0 right-0 w-[min(440px,88%)] border-l border-default',
  top: 'inset-x-0 top-0 h-[min(70%,32rem)] border-b border-default',
  bottom: 'inset-x-0 bottom-0 h-[min(70%,32rem)] border-t border-default',
}[overlayEdge.value]))
const overlayTransition = computed(() => `mq-drawer-${overlayEdge.value}`)

// --- Page panel (#5015) ---------------------------------------------------------
// The stack entry is the source of truth: the panel's `open` follows its `isOpen`;
// anything that closes it (✕, Esc, scrim, `close()`, `closeAll()`) or removes it
// (`reset()`, `closeAll()`'s clean-up) closes the leaf; `after:leave` removes it.
// (Removal on unmount is registered by `useBlockPanelEntry`.)
function onPanelAfterLeave() {
  onEntryAfterLeave()
  openKey = null
  openFrom = null
}
watch(() => !!panelEntry.value?.isOpen, (isOpen) => {
  // Keep `panelId` here — `after:leave` still needs it.
  if (panelId.value && !isOpen) {
    openLeaf.value = null
    openKey = null
    openFrom = null
  }
})
const panelTitle = computed(() => {
  const leaf = openLeaf.value
  if (!leaf) return panelEntry.value?.title ?? ''
  return openPane.value?.label || blockName(leaf.blockId)
})

defineExpose({ activeBreakpoint, collapseStyle, openLeaf, currentTier })
</script>

<template>
  <div
    ref="hostRef"
    class="relative flex h-full w-full"
    :style="cssPath ? { container: `${cqId} / inline-size` } : undefined"
  >
    <!-- published path (#5576): this layout's band rules — numbers + id only -->
    <component :is="'style'" v-if="cssPath">{{ bandCss }}</component>
    <!-- one tuck affordance, reused in every rail (measured + CSS paths) -->
    <DefineTuck v-slot="{ pane, pick, extraClass }">
      <UButton
        type="button"
        variant="ghost"
        color="neutral"
        size="xs"
        :title="tuckTitle(pane)"
        :aria-label="pane.label || pane.blockId"
        class="flex items-center gap-1.5 text-xs font-medium shadow-sm transition-transform hover:text-primary active:scale-95"
        :class="[TUCK_CLASS[pane.recipe.affordance], extraClass]"
        @click="pick()"
      >
        <UIcon name="i-lucide-layout-panel-left" class="size-3.5 shrink-0" />
        <span v-if="pane.recipe.affordance !== 'dot'" class="max-w-28 truncate">{{ pane.label || pane.blockId }}</span>
      </UButton>
    </DefineTuck>

    <!-- one edge rail, shared by both paths (`railEntries` picks the tabs) -->
    <DefineRail v-slot="{ edge }">
      <div v-if="railEntries(edge).length" :class="railClass(edge)">
        <ReuseTuck v-for="entry in railEntries(edge)" :key="entry.key" :pane="entry.pane" :pick="entry.pick" :extra-class="entry.extraClass" />
      </div>
    </DefineRail>

    <!-- In-place collapse (WS6 #875): render the FULL resolved tree — collapsed panes
         stay in their slots as motion handles (provided via LAYOUT_COLLAPSE_KEY) and the
         splitter hands their space back to siblings. No gutter rail. Never on the CSS path. -->
    <template v-if="inPlace">
      <div
        ref="paddedRef"
        class="min-w-0 flex-1 p-(--ui-layout-gap)"
      >
        <CroutonLayoutRenderer
          :node="resolved.root"
          :interactive="interactive"
          :bounded="bounded"
          class="h-full w-full"
          @layout-change="onInnerLayout"
        />
      </div>
    </template>

    <!-- gutter-tabs (default), generalised to PER-EDGE rails (#852): each collapsed pane leaves
         to the edge its recipe names, as its chosen affordance (tab / button / dot). The rails
         reserve space so the visible content reflows inside them.
         PUBLISHED / CSS path (#4866): the same skeleton, but every band is drawn at once,
         switched by the id-scoped classes of this host's band style tag (#5576). Rails come
         from the plan's folds — each tab hides at the bands it isn't folded; a rail hides only
         where all its tabs do. -->
    <template v-else>
      <div class="flex h-full w-full flex-col">
        <ReuseRail edge="top" />

        <div class="flex min-h-0 flex-1">
          <ReuseRail edge="left" />

          <div class="min-w-0 flex-1">
            <!-- CSS path: the whole plan root; folded panes hide per tier inside it. When the
                 WHOLE layout is folded at a tier, this wrapper hides there (the renderer's grid
                 root has an inline `display`, which would beat a hide class on it). -->
            <div
              v-if="cssPath"
              ref="cssWrapperRef"
              class="h-full w-full p-(--ui-layout-gap)"
              :class="hideClasses(cqId, rootAwayTiers)"
              :style="stackCss ? 'container-type:inline-size' : undefined"
            >
              <CroutonLayoutRenderer
                v-if="!contentHidden"
                :node="plan.root"
                :interactive="false"
                :bounded="bounded"
              />
            </div>
            <!-- measured path: the survivors, reflowed — padded once (#5851) -->
            <div
              v-else-if="visibleRoot && !widthRootAway"
              ref="paddedRef"
              class="h-full w-full p-(--ui-layout-gap)"
            >
              <CroutonLayoutRenderer
                :node="visibleRoot"
                :interactive="interactive"
                :bounded="bounded"
                @layout-change="onInnerLayout"
              />
            </div>
            <!-- CSS path (#5687): where the whole layout is buttons (incl. a one-block
                 layout), its buttons show here in one wrapping row. -->
            <LayoutBlockButton
              row
              :items="rootButtonItems"
              :row-class="`p-(--ui-layout-gap) ${buttonRowClass}`"
            />
            <!-- given width (#5689): the whole layout is buttons at that width -->
            <LayoutBlockButton
              row
              :items="widthRootItems"
              row-class="p-(--ui-layout-gap)"
            />
            <div
              v-if="showMessage"
              class="grid h-full w-full place-items-center p-6 text-center text-sm text-muted"
              :class="messageClass"
            >
              Every pane is tucked — tap one on an edge to bring it back.
            </div>
          </div>

          <ReuseRail edge="right" />
        </div>

        <ReuseRail edge="bottom" />
      </div>
    </template>

    <!-- Expand drawer: the peeked pane slides over the content; scrim/✕ slides it back.
         Not used while a page panel holds the leaf (#5015). -->
    <Transition name="mq-scrim">
      <div
        v-if="openLeaf && !panelId"
        class="absolute inset-0 z-40 bg-black/40"
        role="presentation"
        @click="close()"
        @keydown.esc.stop.prevent="close()"
      />
    </Transition>
    <Transition :name="overlayTransition">
      <div
        v-if="openLeaf && !panelId"
        ref="drawerRef"
        role="dialog"
        :aria-label="openPane?.label || openLeaf.blockId"
        tabindex="-1"
        class="absolute z-50 flex flex-col bg-default shadow-2xl outline-none"
        :class="overlayPlacement"
        @keydown.esc.stop.prevent="close()"
      >
        <div class="flex items-center gap-2 border-b border-default px-3 py-2">
          <UIcon
            name="i-lucide-panel-right-open"
            class="size-4 text-muted"
          />
          <span class="text-sm font-medium">{{ openPane?.label || openLeaf.blockId }}</span>
          <UButton
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            class="ml-auto"
            :aria-label="t('form.close')"
            @click="close()"
          />
        </div>
        <div class="min-h-0 flex-1 overflow-auto p-(--ui-layout-gap)">
          <component
            :is="overlayComponent"
            v-if="overlayComponent"
            v-bind="overlayProps"
            class="h-full w-full overflow-auto"
          />
          <div
            v-else
            class="grid h-full w-full place-items-center p-6 text-center text-sm text-error"
          >
            {{ t('layout.block.unknownBlock') }}&nbsp;<code>{{ openLeaf.blockId }}</code>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Page panel (#5015): drawn here (the block keeps its store scope and binding),
         teleported to the page by CroutonPanel. -->
    <CroutonPanel
      v-if="panelId"
      v-model:open="panelOpen"
      v-model:expanded="panelExpanded"
      :title="panelTitle"
      :side="overlayEdge"
      :level="panelLevel"
      @after:leave="onPanelAfterLeave"
    >
      <template #body>
        <template v-if="openLeaf">
          <component
            :is="overlayComponent"
            v-if="overlayComponent"
            v-bind="overlayProps"
            class="h-full w-full"
          />
          <div
            v-else
            class="grid h-full w-full place-items-center p-6 text-center text-sm text-error"
          >
            {{ t('layout.block.unknownBlock') }}&nbsp;<code>{{ openLeaf.blockId }}</code>
          </div>
        </template>
      </template>
    </CroutonPanel>
  </div>
</template>

<style scoped>
.mq-scrim-enter-active, .mq-scrim-leave-active { transition: opacity .2s ease }
.mq-scrim-enter-from, .mq-scrim-leave-to { opacity: 0 }
.mq-drawer-left-enter-active, .mq-drawer-left-leave-active,
.mq-drawer-right-enter-active, .mq-drawer-right-leave-active,
.mq-drawer-top-enter-active, .mq-drawer-top-leave-active,
.mq-drawer-bottom-enter-active, .mq-drawer-bottom-leave-active { transition: transform .28s cubic-bezier(.32,.72,0,1) }
.mq-drawer-right-enter-from, .mq-drawer-right-leave-to { transform: translateX(100%) }
.mq-drawer-left-enter-from, .mq-drawer-left-leave-to { transform: translateX(-100%) }
.mq-drawer-top-enter-from, .mq-drawer-top-leave-to { transform: translateY(-100%) }
.mq-drawer-bottom-enter-from, .mq-drawer-bottom-leave-to { transform: translateY(100%) }
@media (prefers-reduced-motion: reduce) {
  .mq-scrim-enter-active, .mq-scrim-leave-active,
  .mq-drawer-left-enter-active, .mq-drawer-left-leave-active,
  .mq-drawer-right-enter-active, .mq-drawer-right-leave-active,
  .mq-drawer-top-enter-active, .mq-drawer-top-leave-active,
  .mq-drawer-bottom-enter-active, .mq-drawer-bottom-leave-active { transition: none }
}
</style>
