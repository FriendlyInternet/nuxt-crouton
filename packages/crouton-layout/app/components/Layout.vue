<script setup lang="ts">
/**
 * CroutonLayout — the editable panes surface (Sprint 3, #706).
 *
 * A NEW component (the read-only `CroutonLayoutRenderer` is left untouched for
 * `paneBlock` public render). It wraps the renderer with a compose loop:
 *   • a palette of registered `croutonLayoutBlocks` you drag into panes,
 *   • the editable canvas (recursive `CroutonLayoutEditorPane` on Nuxt UI's
 *     `USplitter` — drag onto an edge to split/nest, center to swap, resize),
 *   • a per-block settings sheet (`CroutonLayoutSettingsSheet`, driven by the block's
 *     `configSchema`) — bottom drawer on a phone, right slideover from lg, outside the
 *     box (#5546),
 *   • a preview toggle that renders the read-only result.
 *
 * At one width (#5628): the box draws the layout as it is at the shown width
 * (`resolveLayoutAtWidth(prepareTiers(toEditorBands(tree)), width).root` — same paths and
 * leaves as `root`, only the sizes differ). `startWidth(own, points)` picks that width from
 * the measured canvas area: under 480 its own width (an edit counts up to 479, or the
 * point at or above it), otherwise 960 or more, scaled down to fit (an edit changes the
 * base). « Tailles » opens the shared width slider (`LayoutWidthSlider` +
 * `LayoutPointControls`); a splitter drag goes through `useLayoutWidthEdit.onResize`, so
 * one drag is one edit (#5575) and adding, removing, a group or store-scope change and
 * the first measurement author nothing (`ignoreReflow`). « Aperçu » draws
 * `CroutonLayoutResponsiveRenderer` at the same width. The frame is `canvasHeight` high
 * (or fills its parent), scaled with a transform inside an `overflow-clip` box.
 *
 * A saved block's own editor (#6122, prop `savedBlockId`): every edit counts for the base,
 * a drag never folds a block into its button, no width line / « Save as block » / « At this
 * size »; the list offers the team's other saved blocks first. A tap on a list row adds the
 * block (`addBlock`, same placing as the outside inserter).
 *
 * The `LayoutTree` is the single source of truth: every gesture is a pure
 * transform from `utils/layout-edit`, and the result is emitted via v-model so
 * the owner can persist it (see `useCroutonLayoutStore`). The persisted tree is
 * untrusted on the way back in — leaves are allowlisted by the registry and
 * config is sanitized at render.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useElementSize, useMediaQuery } from '@vueuse/core'
import type { LayoutTree, LayoutNode, LayoutLeaf } from '@fyit/crouton-core/app/types/layout'
import {
  applySizes,
  removeNode,
  setConfig,
  getNode,
  type NodePath,
  type DropEdge,
} from '../utils/layout-edit'
import { withTreeExtras } from '../utils/layout-tree-extras'
import { editAtWidth, editEverySize, pointsOf, rewriteUnchanged, setShownAs, unlinkNested } from '../utils/layout-sizes'
import { clampShare, leafShareAt, sizesForShare } from '../utils/layout-share'
import { LAYOUT_GAP_FALLBACK, LAYOUT_GAP_PX_KEY, readLayoutGap } from '../utils/layout-gap'
import { isLeafButton, isLeafCollapsed } from '../utils/layout-responsive'
import { startWidth } from '../utils/layout-start-width'
import { WIDTH_BASE, WIDTH_MIN, useLayoutWidthEdit } from '../composables/useLayoutWidthEdit'
import LayoutWidthSlider from './LayoutWidthSlider.vue'
import LayoutPointControls from './LayoutPointControls.vue'
import { collectDrawnLayoutStores, liftNestedSources, withDefaultSource } from '../utils/layout-sources'
import {
  dropWithGroup,
  groupColor,
  layoutGroups,
  newGroupSource,
  placeSavedBlock,
  pruneOrphanSources,
  setLeafSource,
  LAYOUT_GROUPS_KEY,
  type StoreFeeds,
} from '../utils/layout-groups'
import { layoutStoreId } from '../composables/useLayoutStoreScope'
import {
  LAYOUT_EDIT_KEY,
  pathKey,
  parsePathKey,
  type LayoutEditApi,
} from '../composables/useCroutonLayoutEdit'
import {
  registerLayoutInserter,
  unregisterLayoutInserter,
  layoutAddTarget,
} from '../composables/useActiveLayoutInserter'
import { touchDragGhost } from '../composables/useLayoutTouchDrag'
import { useSavedLayoutBlocks } from '../composables/useSavedLayoutBlocks'
import { savedBlocksHolding } from '../utils/layout-saved-blocks'

const props = withDefaults(
  defineProps<{
    /** The layout tree to edit (v-model). `null` = empty canvas. */
    modelValue?: LayoutTree | null
    /** When false, render the read-only result only (no palette / edit chrome). */
    editable?: boolean
    /** Show the inner block list. False where an outside Blocks panel takes over (#5091). */
    palette?: boolean
    /** While editable + true, publish this layout through `useActiveLayoutInserter` (#5091). */
    inserterActive?: boolean
    /**
     * The canvas height as CSS text (`480px`, `max(320px, 90svh)`) (#5628). The scaled box
     * is `calc(<canvasHeight> * scale)` high. Omitted: the frame fills its parent.
     */
    canvasHeight?: string
    /**
     * This box is the own editor of that saved block (#6122): every edit counts for the base
     * (no breakpoints), a drag never folds a block into its button, no width line, « Save as
     * block » or « At this size »; the list offers the team's other saved blocks first.
     */
    savedBlockId?: string
  }>(),
  { modelValue: null, editable: true, palette: true, inserterActive: false },
)

const emit = defineEmits<{ 'update:modelValue': [LayoutTree | null] }>()

const { blocks, blocksList, getBlock } = useCroutonLayoutBlocks()
const { t } = useT()
const storeRegistry = useCroutonLayoutStoreRegistry()
const storeFeeds: StoreFeeds = (storeId, blockId) => !!storeRegistry.get(storeId)?.feeds?.[blockId]

// The team's saved blocks (#5426): listed first in the inserter, placed as a `nested`
// copy. Client-only, and only while editing — a read-only (signed-out) page never asks.
// One shared read (`useSavedLayoutBlocks`, #6081) — also used by crouton-pages' editor block.
const { rows: savedRows, refresh: refreshSaved, status: savedStatus } = useSavedLayoutBlocks({ immediate: props.editable })
/**
 * « Délier de cette page » works once the saved list has loaded (#6094): until then the
 * editor draws the stored (maybe old) copy. Optional: a test stub may return no `status`.
 */
const canUnlink = computed(() => savedStatus?.value === 'success')
const savedById = computed(() => new Map((savedRows.value ?? []).map(r => [r.id, r])))
/** A saved block's own editor (#6122); the prop never changes on one mount. */
const isSavedBlockEditor = computed(() => !!props.savedBlockId)

// Local working copy of the root; synced from v-model, emitted on every edit.
const root = ref<LayoutNode | null>(props.modelValue?.root ?? null)
// The tree's store options (#3650) ride along untouched, so an edit never drops them.
const sources = ref<LayoutTree['sources']>(props.modelValue?.sources)
// …and so do its per-size checkpoints (#4762): an inline edit never drops breakpoints;
// adding or removing a block applies to every size's widths (`editEverySize`, #5560).
const breakpoints = ref<LayoutTree['breakpoints']>(props.modelValue?.breakpoints)
// …with their exact-widths mark (#5576): every edit keeps it, until no breakpoints are left (#5584).
const exactBreakpoints = ref<LayoutTree['exactBreakpoints']>(props.modelValue?.exactBreakpoints)
// …and where its folded panes open (#5015).
const foldedOpen = ref<LayoutTree['foldedOpen']>(props.modelValue?.foldedOpen)
watch(
  () => props.modelValue,
  (v) => {
    root.value = v?.root ?? null
    sources.value = v?.sources
    breakpoints.value = v?.breakpoints
    exactBreakpoints.value = v?.exactBreakpoints
    foldedOpen.value = v?.foldedOpen
  },
)

/** Our own last emit — so a `modelValue` that is NOT it (an outside change) ends a drag (#5575). */
let lastEmitted: LayoutTree | null = null

function apply(next: LayoutNode | null) {
  root.value = next
  const tree = next ? withTreeExtras(next, sources.value, breakpoints.value, foldedOpen.value, exactBreakpoints.value) : null
  lastEmitted = tree
  emit('update:modelValue', tree)
}

/** A whole tree from the width rules (#5628): it takes over `root`, `breakpoints` and `exactBreakpoints`. */
function emitTree(t: LayoutTree) {
  root.value = t.root
  breakpoints.value = t.breakpoints
  exactBreakpoints.value = t.exactBreakpoints
  lastEmitted = t
  emit('update:modelValue', t)
}

/** The tree being edited, with every extra (never emitted by itself). */
const editorTree = computed<LayoutTree | null>(() =>
  root.value
    ? withTreeExtras(root.value, sources.value, breakpoints.value, foldedOpen.value, exactBreakpoints.value)
    : null,
)

/**
 * Run the same structural edit (add, remove) on every size's widths (#5560), so the
 * widths set per size survive. Call BEFORE the main root changes; `sources` stay
 * computed from the main root by the caller.
 */
function editBreakpoints(op: (r: LayoutNode) => LayoutNode | null) {
  if (!root.value || !breakpoints.value?.length) return
  const marked = exactBreakpoints.value === true ? { exactBreakpoints: true as const } : {}
  const next = editEverySize({ renderer: 'panes', root: root.value, breakpoints: breakpoints.value, ...marked }, op)
  breakpoints.value = next?.breakpoints
  exactBreakpoints.value = next?.exactBreakpoints
}

/** `n` with its blocks' default sources filled (never written back by itself). */
const filled = (n: LayoutNode | null): LayoutNode | null => (n ? withDefaultSource(n, blocks.value) : null)

/**
 * An edit that can remove a group's last leaf: drop that group's `sources` key too
 * (#5264). Read with default sources filled, so a saved block's leaves that name no
 * source still keep their group (#5338).
 */
function applyEdit(next: LayoutNode | null) {
  sources.value = pruneOrphanSources(sources.value, filled(root.value), filled(next))
  apply(next)
}

// ---- Groups (#5264): a leaf's `source` is its group -----------------------
// Read on the tree with default sources filled, so a leaf saved before its block
// declared a source still counts in its group (never written back by itself).
const filledRoot = computed<LayoutNode | null>(() => filled(root.value))
const groups = computed(() => layoutGroups(filledRoot.value))
const groupIndex = computed(() => new Map(groups.value.map((src, i) => [src, i])))
provide(LAYOUT_GROUPS_KEY, groupIndex)

// ---- One width at a time (#5628) ------------------------------------------
/** Read by the width rules while there is no layout; never emitted (no pane, no resize). */
const EMPTY_TREE: LayoutTree = { renderer: 'panes', root: { type: 'leaf', blockId: '' } }
// The area AROUND the frame is measured, never the frame itself; rounded down.
const areaRef = ref<HTMLElement | null>(null)
const { width: areaW } = useElementSize(areaRef)
const own = computed(() => Math.floor(areaW.value))
const treePoints = computed(() => (editorTree.value ? pointsOf(editorTree.value) : []))
const start = computed(() => startWidth(own.value, treePoints.value))
// « Tailles »: while open, the slider's width is shown and edited. Opening, sliding and
// closing emit nothing.
const sliderOpen = ref(false)
const sliderWidth = ref(WIDTH_BASE)
function toggleSizes() {
  if (!sliderOpen.value) sliderWidth.value = start.value.edit
  sliderOpen.value = !sliderOpen.value
}
const shownWidth = computed(() => (sliderOpen.value ? sliderWidth.value : start.value.shown))
// A saved block's own editor edits the base only (#6122): the PUT refuses `breakpoints`.
const editWidth = computed(() => (isSavedBlockEditor.value ? WIDTH_BASE : sliderOpen.value ? sliderWidth.value : start.value.edit))

const {
  points,
  pointHere,
  range,
  panelText,
  resolved,
  onResize,
  movePointTo,
  removePointHere,
  startDrag,
  endDrag,
  ignoreReflow,
} = useLayoutWidthEdit({
  tree: () => editorTree.value ?? EMPTY_TREE,
  shownWidth: () => shownWidth.value,
  editWidth: () => editWidth.value,
  modelValue: () => props.modelValue,
  lastEmitted: () => lastEmitted,
  update: emitTree,
})

/** What the box draws: the layout at the shown width (same paths and leaves as `root`). */
const shownRoot = computed<LayoutNode | null>(() => (root.value ? resolved.value.root : null))

// The frame is the shown width, scaled down when the area is narrower (no transform at 1).
const scale = computed(() => (areaW.value > 0 ? Math.min(1, areaW.value / shownWidth.value) : 1))
const clipStyle = computed(() => ({
  width: `${shownWidth.value * scale.value}px`,
  height: props.canvasHeight ? `calc(${props.canvasHeight} * ${scale.value})` : '100%',
}))
const frameStyle = computed(() => ({
  width: `${shownWidth.value}px`,
  height: props.canvasHeight ?? (scale.value === 1 ? '100%' : `calc(100% / ${scale.value})`),
  ...(scale.value < 1 ? { transform: `scale(${scale.value})`, transformOrigin: 'top left' } : {}),
}))

/** The line above the box: which width you see. */
const lineText = computed(() => {
  if (!sliderOpen.value) {
    return start.value.shown < 480
      ? t('layout.block.widthOwn', { width: start.value.edit })
      : t('layout.block.widthBase', { width: start.value.shown })
  }
  const shown = t('layout.block.widthShown', { width: shownWidth.value })
  const tag = scale.value < 1
    ? t('layout.block.widthScaled')
    : shownWidth.value >= WIDTH_BASE
      ? t('layout.block.widthBaseTag')
      : pointsText(points.value.length)
  return `${shown} · ${tag}`
})
/** « aucun point d'arrêt », « 1 point d'arrêt », « {count} points d'arrêt » (`useT` has no plural form). */
function pointsText(count: number) {
  if (count === 0) return t('layout.block.widthPointsNone')
  if (count === 1) return t('layout.block.widthPointsOne')
  return t('layout.block.widthPoints', { count })
}
/** What a change does here — without folding, which this box cannot do. */
const lineHint = computed(() =>
  pointHere.value == null && editWidth.value < WIDTH_BASE
    ? t('layout.block.makePointLine', { width: editWidth.value })
    : panelText.value,
)
/** The number field moved the point: the slider follows it. */
function onMovePoint(v: number) {
  const p = movePointTo(v)
  if (p != null) sliderWidth.value = p
}

// ---- Edit API (provided to every editor pane) -----------------------------
const dragging = ref(false)
const selectedPath = ref<string | null>(null)
// The editable root: a tapped pane is looked up inside this layout only (#5546).
const layoutRoot = ref<HTMLElement | null>(null)
// Same switch as the settings sheet: below it the settings come up from the bottom.
const wide = useMediaQuery('(min-width: 1024px)')

const editApi: LayoutEditApi = {
  dragging,
  selectedPath,
  // The blocks folded at the shown width: their panes stay drawn with a badge.
  folded: computed(() => resolved.value.collapsed),
  // The pane ids / block ids drawn as a button at the shown width (#5735).
  buttons: computed(() => resolved.value.buttons),
  // A saved block's own editor never folds a block into its button (#6122).
  canFold: !isSavedBlockEditor.value,
  drop(path, blockId, edge) {
    // A new block makes the splitter reflow; that is not a drag.
    ignoreReflow()
    const saved = savedById.value.get(blockId)
    if (saved) {
      // `apply`, not `applyEdit`: `placeSavedBlock` already dropped the keys whose groups left.
      const placed = placeSavedBlock(root.value, sources.value, path, edge, saved, blocks.value)
      editBreakpoints(r => placeSavedBlock(r, sources.value, path, edge, saved, blocks.value).root)
      sources.value = placed.sources
      apply(placed.root)
      return
    }
    const selected = selectedLeafFilled()
    editBreakpoints(r => dropWithGroup(r, path, blockId, edge, getBlock(blockId), storeFeeds, selected))
    applyEdit(dropWithGroup(root.value, path, blockId, edge, getBlock(blockId), storeFeeds, selected))
  },
  remove(path) {
    ignoreReflow()
    editBreakpoints(r => removeNode(r, path))
    applyEdit(removeNode(root.value, path))
    selectedPath.value = null
  },
  // A drag counts at the edit width (#5628): the base on a laptop, a point on a phone.
  // `as` (#5795): a drag can fold a block into its button and open it again.
  resize(path, sizes, as) {
    if (isSavedBlockEditor.value) onResize(path, sizes)
    else onResize(path, sizes, as)
  },
  select(path) {
    if (!wide.value) {
      // On a phone: drop the focus first, so closing the sheet never gives it back to a
      // text and opens the keyboard; then scroll the tapped block above the sheet (#5546).
      (document.activeElement as HTMLElement | null)?.blur?.()
      selectedPath.value = pathKey(path)
      const key = path.join('.')
      nextTick(() => {
        layoutRoot.value
          ?.querySelector(`[data-path="${key}"]`)
          ?.scrollIntoView?.({ block: 'start', inline: 'nearest' })
      })
      return
    }
    selectedPath.value = pathKey(path)
  },
}
provide(LAYOUT_EDIT_KEY, editApi)

/** Add a block by a tap (#6122): right of the selected block, right of the whole box, or the first one. */
function addBlock(blockId: string) {
  const tgt = layoutAddTarget(
    root.value,
    selectedPath.value === null ? null : parsePathKey(selectedPath.value),
  )
  editApi.drop(tgt.path, blockId, tgt.edge)
}

/**
 * The inner list: the registry's blocks; in a saved block's own editor (#6122) the team's
 * other saved blocks first, without the block and every saved block holding it.
 */
const paletteItems = computed(() => {
  const registry = blocksList.value.map(b => ({ id: b.id, name: b.name, icon: b.icon }))
  if (!props.savedBlockId) return registry
  const rows = savedRows.value ?? []
  const held = savedBlocksHolding(props.savedBlockId, rows)
  return [...rows.filter(r => !held.has(r.id)).map(r => ({ id: r.id, name: r.name, icon: r.icon })), ...registry]
})

// ---- Outside inserter (#5091) ---------------------------------------------
const inserterId = Symbol('layout-inserter')
watch(
  () => props.editable && props.inserterActive,
  (on) => {
    if (!on) {
      unregisterLayoutInserter(inserterId)
      return
    }
    registerLayoutInserter({
      id: inserterId,
      // The team's saved blocks first (newest first, as the list endpoint sorts), then the registry.
      items: () => [
        ...(savedRows.value ?? []).map(r => ({ id: r.id, name: r.name, icon: r.icon, description: r.description ?? '' })),
        ...blocksList.value.map(b => ({ id: b.id, name: b.name, icon: b.icon, description: b.description })),
      ],
      add: addBlock,
      // A finger drag from the phone sheet lands where it was let go (#5188)
      drop: (path, blockId, edge) => editApi.drop(path, blockId, edge),
      setDragging: (v) => {
        dragging.value = v
      },
    })
  },
  { immediate: true },
)
onBeforeUnmount(() => unregisterLayoutInserter(inserterId))

// ---- Palette drag ----------------------------------------------------------
const DROP_MIME = 'application/x-crouton-block'
function onPaletteDragStart(e: DragEvent, blockId: string) {
  e.dataTransfer?.setData(DROP_MIME, blockId)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
  dragging.value = true
}
function onPaletteDragEnd() {
  dragging.value = false
}
function onEmptyDrop(e: DragEvent) {
  e.preventDefault()
  const blockId = e.dataTransfer?.getData(DROP_MIME)
  if (blockId) editApi.drop([], blockId, 'center')
}
function allowDrop(e: DragEvent) {
  if (e.dataTransfer?.types.includes(DROP_MIME)) e.preventDefault()
}

// ---- Preview toggle --------------------------------------------------------
const previewing = ref(false)

// ---- Config panel for the selected leaf ------------------------------------
const selectedNode = computed<LayoutNode | null>(() =>
  selectedPath.value !== null && root.value
    ? getNode(root.value, parsePathKey(selectedPath.value))
    : null,
)
const selectedLeaf = computed(() =>
  selectedNode.value?.type === 'leaf' ? selectedNode.value : null,
)
const selectedDef = computed(() =>
  selectedLeaf.value ? getBlock(selectedLeaf.value.blockId) : undefined,
)
/** A selected nested box: its panel holds « Retirer » (#5454), plus « Délier » for a saved block (`ref`, #6094). */
const selectedNested = computed(() =>
  selectedNode.value?.type === 'nested' ? selectedNode.value : null,
)
const selectedName = computed(() =>
  selectedLeaf.value
    ? (selectedDef.value?.name || selectedLeaf.value.blockId)
    : (selectedNested.value?.label || t('layout.block.savedBlock')),
)
/** The settings sheet is open for a selected block, but hidden while a block is dragged in or previewed. */
const settingsOpen = computed(() =>
  !previewing.value && !dragging.value && !!(selectedLeaf.value || selectedNested.value),
)
/**
 * The sheet was closed by the user (✕, Esc, flick down): clear the selection. Never while a
 * drag or the preview hides it — the drop joins the selected block's group (#5546).
 */
function onSheetOpen(v: boolean) {
  if (!v && !dragging.value && !previewing.value) selectedPath.value = null
}
/** Remove the selected block from the settings panel; `remove` also closes the panel. */
function removeSelected() {
  if (selectedPath.value !== null) editApi.remove(parsePathKey(selectedPath.value))
}

/**
 * Turn the selected saved block into loose blocks on this page only (#6094). Its own group
 * settings go to the box first (as `onSaved`), then `unlinkNested` runs at every size and
 * `emitTree` takes over root + breakpoints. The settings close.
 */
// ---- « Modifier le bloc » (#6122): the saved block's own editor ------------
const editingId = ref<string | null>(null)
const editOpen = ref(false)
/** Open the selected saved block's own editor; the selection (and the settings) close. */
function editSelected() {
  const id = selectedNested.value?.ref
  if (!id) return
  editingId.value = id
  editOpen.value = true
  selectedPath.value = null
}

function unlinkSelected() {
  if (selectedPath.value === null || !editorTree.value) return
  const path = parsePathKey(selectedPath.value)
  ignoreReflow()
  const lifted = liftNestedSources(root.value!, sources.value)
  sources.value = lifted.sources
  root.value = lifted.root
  emitTree(unlinkNested(editorTree.value!, path))
  selectedPath.value = null
}

/** The selected leaf with its block's default source filled (for picking a group). */
function selectedLeafFilled(): LayoutLeaf | null {
  const leaf = selectedLeaf.value
  if (!leaf) return null
  return withDefaultSource(leaf, blocks.value) as LayoutLeaf
}

// ---- Group section for the selected leaf (#5264) ---------------------------
const selectedSource = computed(() => selectedLeafFilled()?.source)
const selectedStoreId = computed(() => (selectedSource.value ? layoutStoreId(selectedSource.value) : undefined))
const selectedGroupIndex = computed(() =>
  selectedSource.value !== undefined ? groupIndex.value.get(selectedSource.value) ?? 0 : 0,
)
const groupSchema = computed(() =>
  selectedStoreId.value ? storeRegistry.get(selectedStoreId.value)?.optionsSchema ?? [] : [],
)
/** The other groups of the same store, for *Join group*. */
const joinableGroups = computed(() =>
  groups.value
    .filter(src => src !== selectedSource.value && layoutStoreId(src) === selectedStoreId.value)
    .map(src => ({ label: t('layout.block.groupName', { n: (groupIndex.value.get(src) ?? 0) + 1 }), value: src })),
)

function moveSelectedTo(source: string) {
  if (!root.value || selectedPath.value === null) return
  ignoreReflow()
  applyEdit(setLeafSource(root.value, parsePathKey(selectedPath.value), source))
}
// ---- Block or button at this size (#5735) ----------------------------------
/** The widths the choice counts for: the base, up to the edit width, or from the point below. */
const shownRangeText = computed(() => {
  if (editWidth.value >= WIDTH_BASE) return t('layout.block.shownRangeBase')
  return range.value.from === WIDTH_MIN
    ? t('layout.block.shownRangeTo', { to: range.value.to })
    : t('layout.block.shownRangeFromTo', { from: range.value.from, to: range.value.to })
})
/** How the selected leaf is shown at the shown width: folded ⇒ neither choice. */
const shownAs = computed<'block' | 'button' | undefined>(() => {
  const leaf = selectedLeaf.value
  if (!leaf) return undefined
  const c = new Set(resolved.value.collapsed)
  if (isLeafCollapsed(leaf, c)) return undefined
  return isLeafButton(leaf, new Set(resolved.value.buttons), c) ? 'button' : 'block'
})
const shownItems = computed(() => [
  { label: t('layout.block.shownBlock'), value: 'block' },
  { label: t('layout.block.shownButton'), value: 'button' },
])
// ---- « Largeur » (#5763): the leaf's share of its row ----------------------
// The layout gap in px (#5851), read from a probe inside the frame (`p-(--ui-layout-gap)`, its
// `padding-left`), so a value a theme sets on any ancestor of the frame counts. 12 before mount.
const gapProbe = ref<HTMLElement | null>(null)
const gapPx = ref(LAYOUT_GAP_FALLBACK)
// The editors below count one gap per line in their sums (step 11b).
provide(LAYOUT_GAP_PX_KEY, gapPx)
function readGap() {
  if (gapProbe.value) gapPx.value = readLayoutGap(gapProbe.value)
}
onMounted(readGap)
watch([areaW, shownWidth], () => nextTick(readGap))
/** The field at the shown width, or null where a width means nothing. Follows a drag and the slider. */
const widthShare = computed(() =>
  selectedLeaf.value && shownRoot.value && selectedPath.value !== null
    ? leafShareAt(shownRoot.value, parsePathKey(selectedPath.value), shownWidth.value, resolved.value, blocks.value, gapPx.value)
    : null,
)
/** Bumped to remount the field, so it shows the value again instead of what was typed. */
const widthKey = ref(0)
/** A committed value: saved at the edit width like a drag; one emit, the selection stays. */
function setWidth(v: number | null | undefined) {
  const share = widthShare.value
  if (!share || !editorTree.value) return
  // An emptied field: show the value again.
  if (v == null || Number.isNaN(v)) {
    widthKey.value++
    return
  }
  // The field re-sends the unchanged value on every blur and on Enter: nothing to do (checked
  // before clamping, so the value shown is never saved again).
  if (Math.round(v) === share.value) return
  const typed = clampShare(share, v)
  // Kept back to the value already shown (5 where the least is shown): show it again.
  if (typed === share.value) {
    widthKey.value++
    return
  }
  endDrag()
  // The box is drawn again; that is not a drag.
  ignoreReflow()
  emitTree(editAtWidth(editorTree.value, editWidth.value, view => ({
    ...view,
    root: applySizes(view.root, share.parentPath, sizesForShare(view.root, share, typed, resolved.value)),
  })))
}

const shownLine = computed(() => {
  if (shownAs.value === 'button') return t('layout.block.shownButtonLine')
  if (shownAs.value !== 'block') return t('layout.block.shownFoldedLine')
  return widthShare.value && widthShare.value.minPx > 0
    ? t('layout.block.widthLeast', { width: widthShare.value.minPx })
    : t('layout.block.shownBlockLine')
})
/** Choose block or button at the edit width, like a drag; one emit, the selection stays. */
function setShown(v: string | number) {
  if (!editorTree.value || selectedPath.value === null) return
  if (v !== 'block' && v !== 'button') return
  const next = setShownAs(editorTree.value, parsePathKey(selectedPath.value), editWidth.value, v)
  if (next === editorTree.value) return
  // The box is drawn again; that is not a drag.
  ignoreReflow()
  emitTree(next)
}

function startNewGroup() {
  if (!selectedStoreId.value) return
  moveSelectedTo(newGroupSource(root.value, sources.value, selectedStoreId.value))
}

/** Current value of a group setting, falling back to its default. */
function groupFieldValue(name: string): unknown {
  const field = groupSchema.value.find(f => f.name === name)
  const src = selectedSource.value
  return (src ? sources.value?.[src]?.options?.[name] : undefined) ?? field?.default
}
function updateGroupField(name: string, value: unknown) {
  const src = selectedSource.value
  if (!src || !root.value) return
  const current = sources.value?.[src]
  sources.value = {
    ...(sources.value ?? {}),
    [src]: { ...(current ?? {}), options: { ...(current?.options ?? {}), [name]: value } },
  }
  apply(root.value)
}

/** Current value for a config field, falling back to its default. */
function fieldValue(name: string): unknown {
  const field = selectedDef.value?.configSchema?.find(f => f.name === name)
  return selectedLeaf.value?.config?.[name] ?? field?.default
}
function updateField(name: string, value: unknown) {
  if (!selectedLeaf.value || selectedPath.value === null) return
  const next = { ...(selectedLeaf.value.config ?? {}), [name]: value }
  apply(setConfig(root.value!, parsePathKey(selectedPath.value), next))
}

function clearLayout() {
  apply(null)
  selectedPath.value = null
}

// ---- Save as block (#5338) -------------------------------------------------
// Why « Save as block » is off right now (its tooltip), or null when it is on.
const saveDisabledReason = computed<string | null>(() => {
  if (!root.value) return t('layout.saveBlock.disabledEmpty')
  if (root.value.type === 'nested' && root.value.ref) return t('layout.saveBlock.disabledAlready')
  // Off only while a width really has its own setting; a checkpoint that changes nothing is fine (#5560).
  // The exact-widths mark goes in too, so the check reads the bands the page draws (#5602).
  if (rewriteUnchanged(withTreeExtras(root.value, sources.value, breakpoints.value, undefined, exactBreakpoints.value)).breakpoints) return t('layout.saveBlock.disabledSizes')
  return null
})
// What is saved: the box with every inner setting moved onto it, so the copy
// carries no `sources` of its own and the box keeps loading the same data.
const saveTree = computed<LayoutTree | null>(() => {
  if (!root.value) return null
  const lifted = liftNestedSources(root.value, sources.value)
  return withTreeExtras(lifted.root, lifted.sources)
})
/** The block was saved: the box becomes one nested node pointing at it. */
function onSaved({ id, name }: { id: string, name: string }) {
  if (!root.value) return
  const lifted = liftNestedSources(root.value, sources.value)
  sources.value = lifted.sources
  // `apply`, not `applyEdit`: the same groups are still drawn, one level down, so no key is pruned.
  apply({ type: 'nested', ref: id, label: name, layout: { renderer: 'panes', root: lifted.root } })
  selectedPath.value = null
  // The new block joins the team's list (#5426).
  refreshSaved()
}

// ---- Editor data scope for saved blocks (#5338) ----------------------------
// A nested node's preview is a read-only renderer; with no scope above it, it
// would make its own store copies with no options. So a box holding a nested
// node wraps its canvas in a scope built from the box's `sources`.
function containsNested(n: LayoutNode, depth = 0): boolean {
  if (depth > 24) return false
  if (n.type === 'nested') return true
  return n.type === 'split' && n.children.some(c => containsNested(c, depth + 1))
}
const hasNested = computed(() => !!root.value && containsNested(root.value))
const editorStores = computed(() =>
  root.value
    ? collectDrawnLayoutStores(withTreeExtras(root.value, sources.value, breakpoints.value, foldedOpen.value, exactBreakpoints.value), blocks.value)
    : [],
)
// Keyed by options too: the scope reads its stores once, and a group setting changes them.
const storesKey = computed(() => JSON.stringify(editorStores.value))
// A rebuilt store scope remounts the panes; their splitter's reflow is not a drag.
watch(storesKey, () => ignoreReflow())
</script>

<template>
  <!-- Read-only mode: just the renderer -->
  <div v-if="!editable" class="h-full w-full">
    <CroutonLayoutRenderer v-if="root" :node="root" />
    <div v-else class="h-full w-full flex items-center justify-center text-sm text-muted">
      {{ t('layout.block.empty') }}
    </div>
  </div>

  <!-- Editable mode -->
  <div v-else ref="layoutRoot" class="crouton-layout @container flex h-full w-full flex-col">
    <!-- Toolbar -->
    <div class="flex flex-wrap items-center gap-2 border-b border-default px-3 py-2">
      <!-- No viability label (#5821): the page stacks rows itself, so it would always say « Valide ». -->
      <div class="flex-1" />
      <UButton
        size="xs"
        variant="ghost"
        :icon="previewing ? 'i-lucide-pencil' : 'i-lucide-eye'"
        @click="previewing = !previewing"
      >
        {{ previewing ? t('layout.block.edit') : t('layout.block.preview') }}
      </UButton>
      <CroutonLayoutSaveAsBlock
        v-if="!isSavedBlockEditor"
        :tree="saveTree"
        :disabled-reason="saveDisabledReason"
        @saved="onSaved"
      />
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-rotate-ccw"
        :disabled="!root"
        @click="clearLayout"
      >
        {{ t('layout.block.clear') }}
      </UButton>
    </div>

    <!-- Narrow (its container, not the viewport): palette = top scroll strip,
         canvas full width; side-by-side from @2xl. Settings live outside the box
         (CroutonLayoutSettingsSheet, #5546). -->
    <div class="relative flex min-h-0 flex-1 flex-col @2xl:flex-row">
      <!-- Palette -->
      <aside
        v-if="!previewing && palette"
        class="shrink-0 border-b border-default p-2 @2xl:w-52 @2xl:overflow-auto @2xl:border-b-0 @2xl:border-r"
      >
        <p class="px-1 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">
          {{ t('layout.block.blocks') }}
        </p>
        <ul class="flex flex-row gap-1 overflow-x-auto @2xl:flex-col @2xl:overflow-x-visible">
          <!-- A tap adds the block (#6122), a drag places it; a button, so it works with the keyboard -->
          <li v-for="block in paletteItems" :key="block.id" class="shrink-0 @2xl:shrink">
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              block
              draggable="true"
              data-testid="palette-item"
              :data-block-id="block.id"
              :icon="block.icon || undefined"
              class="cursor-grab justify-start active:cursor-grabbing"
              @click="addBlock(block.id)"
              @dragstart="onPaletteDragStart($event, block.id)"
              @dragend="onPaletteDragEnd"
            >
              <span class="truncate">{{ block.name }}</span>
            </UButton>
          </li>
        </ul>
        <p v-if="!paletteItems.length" class="px-1 text-xs text-muted">
          {{ t('layout.block.noBlocks') }}
        </p>
      </aside>

      <!-- Canvas: the width line, then the box at one width (#5628) -->
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <!-- Which width you see; « Tailles » opens the slider for the other widths -->
        <div
          v-if="root && !previewing && !isSavedBlockEditor"
          data-testid="layout-width-line"
          class="flex shrink-0 flex-col gap-2 border-b border-default px-3 py-2"
        >
          <div class="flex items-center gap-2">
            <UIcon
              :name="shownWidth < 480 ? 'i-lucide-smartphone' : 'i-lucide-laptop'"
              class="size-4 shrink-0 text-muted"
            />
            <span
              class="min-w-0 truncate text-xs text-muted"
              data-testid="layout-width-text"
            >{{ lineText }}</span>
            <div class="flex-1" />
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-ruler"
              data-testid="layout-sizes-toggle"
              :aria-expanded="sliderOpen"
              @click="toggleSizes"
            >
              {{ t('layout.block.sizes') }}
            </UButton>
          </div>
          <template v-if="sliderOpen">
            <!-- Shortcuts and ruler: one row on a wide box -->
            <div class="flex flex-col gap-2 @2xl:flex-row @2xl:items-end [&>*]:min-w-0 @2xl:[&>*]:flex-1">
              <LayoutWidthSlider
                v-model:width="sliderWidth"
                :points="points"
                :point-here="pointHere"
                :range="range"
              />
            </div>
            <LayoutPointControls
              :text="lineHint"
              :point="pointHere"
              @move="onMovePoint"
              @remove="removePointHere"
            />
          </template>
        </div>

        <!-- The area around the frame: measured for the starting width and the scale -->
        <div
          ref="areaRef"
          class="relative min-h-0 min-w-0 flex-1"
        >
          <!-- The scaled box: overflow-clip, so tapping a lower block never scrolls it -->
          <div
            data-testid="layout-clip"
            class="mx-auto overflow-clip"
            :style="clipStyle"
          >
            <!-- The frame: the shown width, scaled to fit; one drag is one edit (#5575) -->
            <div
              data-testid="layout-frame"
              class="@container"
              :style="frameStyle"
              @pointerdown.capture="startDrag"
            >
              <!-- The layout gap probe (#5851): drawn (`invisible`, not `hidden`), takes no taps -->
              <span
                ref="gapProbe"
                aria-hidden="true"
                data-testid="layout-gap-probe"
                class="pointer-events-none invisible absolute p-(--ui-layout-gap)"
              />
              <!-- Preview: the shown width's version -->
              <CroutonLayoutResponsiveRenderer
                v-if="previewing && editorTree"
                :tree="editorTree"
                :width="shownWidth"
                :interactive="false"
                bounded
              />

              <!-- Empty drop target -->
              <div
                v-else-if="!root"
                data-testid="empty-drop"
                class="flex h-full w-full items-center justify-center p-6"
                @dragover="allowDrop"
                @drop="onEmptyDrop"
              >
                <div
                  class="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-default px-10 py-12 text-center text-sm text-muted transition-colors"
                  :class="dragging ? 'border-primary bg-primary/5 text-primary' : ''"
                >
                  <UIcon name="i-lucide-layout-template" class="size-8" />
                  <span>{{ t('layout.block.dropHere') }}</span>
                </div>
              </div>

              <!-- Editable tree holding a saved block: its preview reads the box's data (#5338) -->
              <!-- runtime-cost-ok: storesKey changes only when a group or a group setting changes; the store scope reads its stores once, so it must rebuild -->
              <CroutonLayoutStoreScope
                v-else-if="hasNested"
                :key="storesKey"
                :stores="editorStores"
              >
                <CroutonLayoutEditorPane :node="shownRoot!" :path="[]" />
              </CroutonLayoutStoreScope>

              <!-- Editable tree -->
              <CroutonLayoutEditorPane v-else :node="shownRoot!" :path="[]" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Settings of the selected block: outside the box, so the canvas keeps its width (#5546) -->
    <CroutonLayoutSettingsSheet
      :open="settingsOpen"
      :title="selectedName"
      @update:open="onSheetOpen"
    >
      <div data-testid="config-panel" class="flex flex-col">
        <!-- At this size (#5735): the leaf as a block or a button at the edit width -->
        <section
          v-if="selectedLeaf"
          data-testid="shown-as-section"
          class="mb-3 flex flex-col gap-2 border-b border-default pb-3"
        >
          <!-- Not in a saved block's own editor (#6122): one arrangement for all widths -->
          <template v-if="!isSavedBlockEditor">
            <div class="flex flex-wrap items-baseline gap-x-2">
              <span class="text-xs font-semibold uppercase tracking-wide text-muted">{{ t('layout.block.shownAt') }}</span>
              <span
                class="text-xs text-muted"
                data-testid="shown-as-range"
              >{{ shownRangeText }}</span>
            </div>
            <UTabs
              :items="shownItems"
              :model-value="shownAs"
              :content="false"
              size="xs"
              data-testid="shown-as-tabs"
              @update:model-value="setShown"
            />
            <p
              class="text-xs text-muted"
              data-testid="shown-as-line"
            >
              {{ shownLine }}
            </p>
          </template>
          <!-- « Largeur » (#5763): the leaf's share of its row, when blocks are side by side -->
          <div
            v-if="widthShare"
            data-testid="width-share-row"
            class="flex items-center gap-2"
          >
            <span class="text-xs font-semibold uppercase tracking-wide text-muted">{{ t('layout.block.width') }}</span>
            <!-- runtime-cost-ok: widthKey bumps only when a typed value was emptied or kept back to the value already shown; the field must remount to show that value again -->
            <UInputNumber
              :key="widthKey"
              data-testid="width-share"
              :model-value="widthShare.value"
              :min="widthShare.least"
              :max="widthShare.most"
              :step="1"
              size="xs"
              @update:model-value="setWidth"
            />
            <span class="text-xs text-muted">%</span>
          </div>
        </section>

        <!-- Group (#5264): the leaf's source; blocks in one group share one set of data -->
        <section
          v-if="selectedSource"
          data-testid="group-section"
          class="mb-3 flex flex-col gap-2 border-b border-default pb-3"
        >
          <div class="flex items-center gap-2 text-sm">
            <span
              class="size-2.5 shrink-0 rounded-full"
              :class="groupColor(selectedGroupIndex)"
              aria-hidden="true"
            />
            <span class="text-xs font-semibold uppercase tracking-wide text-muted">{{ t('layout.block.group') }}</span>
            <span data-testid="group-name">{{ t('layout.block.groupName', { n: selectedGroupIndex + 1 }) }}</span>
          </div>
          <UButton
            size="xs"
            variant="outline"
            color="neutral"
            icon="i-lucide-plus"
            data-testid="group-start-new"
            @click="startNewGroup"
          >
            {{ t('layout.block.startNewGroup') }}
          </UButton>
          <UFormField
            v-if="joinableGroups.length"
            :label="t('layout.block.joinGroup')"
            name="joinGroup"
          >
            <USelect
              data-testid="group-join"
              :model-value="undefined"
              :items="joinableGroups"
              :placeholder="t('layout.block.joinGroup')"
              @update:model-value="moveSelectedTo(String($event))"
            />
          </UFormField>
          <template v-if="groupSchema.length">
            <p class="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">
              {{ t('layout.block.groupSettings') }}
            </p>
            <UFormField
              v-for="field in groupSchema"
              :key="`group-${field.name}`"
              :label="field.label || field.name"
              :name="`group-${field.name}`"
            >
              <USwitch
                v-if="field.type === 'boolean'"
                :model-value="Boolean(groupFieldValue(field.name))"
                @update:model-value="updateGroupField(field.name, $event)"
              />
              <UInputNumber
                v-else-if="field.type === 'number'"
                :model-value="Number(groupFieldValue(field.name) ?? 0)"
                @update:model-value="updateGroupField(field.name, $event)"
              />
              <USelect
                v-else-if="field.type === 'select'"
                :data-testid="`group-field-${field.name}`"
                :model-value="String(groupFieldValue(field.name) ?? '')"
                :items="field.options || []"
                @update:model-value="updateGroupField(field.name, $event)"
              />
              <UInput
                v-else
                :model-value="String(groupFieldValue(field.name) ?? '')"
                @update:model-value="updateGroupField(field.name, $event)"
              />
            </UFormField>
          </template>
        </section>

        <div
          v-if="selectedDef?.configSchema?.length"
          class="flex flex-col gap-3"
        >
          <UFormField
            v-for="field in selectedDef.configSchema"
            :key="field.name"
            :label="field.label || field.name"
            :name="field.name"
          >
            <USwitch
              v-if="field.type === 'boolean'"
              :model-value="Boolean(fieldValue(field.name))"
              @update:model-value="updateField(field.name, $event)"
            />
            <UInputNumber
              v-else-if="field.type === 'number'"
              :model-value="Number(fieldValue(field.name) ?? 0)"
              @update:model-value="updateField(field.name, $event)"
            />
            <USelect
              v-else-if="field.type === 'select'"
              :model-value="String(fieldValue(field.name) ?? '')"
              :items="field.options || []"
              @update:model-value="updateField(field.name, $event)"
            />
            <UInput
              v-else
              :model-value="String(fieldValue(field.name) ?? '')"
              @update:model-value="updateField(field.name, $event)"
            />
          </UFormField>
        </div>

        <!-- « Modifier le bloc » (#6122): only for a saved block with a row, never inside its own editor -->
        <div
          v-if="selectedNested?.ref && savedById.has(selectedNested.ref) && !isSavedBlockEditor"
          class="mt-3"
        >
          <UButton
            block
            color="neutral"
            variant="outline"
            icon="i-lucide-pencil"
            data-testid="block-edit"
            @click="editSelected"
          >
            {{ t('layout.block.editBlock') }}
          </UButton>
          <p class="text-xs text-muted mt-1">
            {{ t('layout.block.editBlockHint') }}
          </p>
        </div>

        <div v-if="selectedNested?.ref" class="mt-3">
          <UButton
            block
            color="neutral"
            variant="outline"
            icon="i-lucide-unlink"
            data-testid="block-unlink"
            :disabled="!canUnlink"
            @click="unlinkSelected"
          >
            {{ t('layout.block.unlink') }}
          </UButton>
          <p class="text-xs text-muted mt-1">
            {{ t('layout.block.unlinkHint') }}
          </p>
        </div>

        <USeparator class="my-3" />
        <UButton
          block
          color="error"
          variant="outline"
          icon="i-lucide-trash-2"
          data-testid="block-remove"
          @click="removeSelected"
        >
          {{ t('layout.block.remove', { name: selectedName }) }}
        </UButton>
      </div>
    </CroutonLayoutSettingsSheet>

    <!-- The saved block's own editor (#6122): beside the sheet, which closes when it opens -->
    <CroutonLayoutEditSavedBlock
      v-if="editingId"
      v-model:open="editOpen"
      :block-id="editingId"
    />

    <!-- The copy that follows a finger dragging a block in from the phone sheet (#5188) -->
    <Teleport to="body">
      <div
        v-if="touchDragGhost && inserterActive"
        data-testid="touch-drag-ghost"
        class="pointer-events-none fixed z-[100] flex items-center gap-2 rounded-md border border-primary bg-default px-2 py-1.5 text-sm shadow-lg"
        :style="{ left: touchDragGhost.x + 'px', top: touchDragGhost.y + 'px', transform: 'translate(-50%, -130%)' }"
      >
        <UIcon :name="touchDragGhost.icon" class="size-4" />
        {{ touchDragGhost.label }}
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* The drop zone under the finger during a touch drag (#5188): the zone's hover look */
.crouton-layout :deep([data-touch-over]) {
  border-color: var(--ui-primary);
  background-color: color-mix(in oklab, var(--ui-primary) 25%, transparent);
}
</style>
