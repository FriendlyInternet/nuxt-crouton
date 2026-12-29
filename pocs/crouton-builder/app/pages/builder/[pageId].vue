<script setup lang="ts">
/**
 * /builder/[pageId] — the PAGE BOARD, phone-first (#2375).
 *
 * The page's layout fills the screen as a splitter tree (BoardTree): drag a
 * pane edge to resize, drag a block chip onto a pane edge to add it, drag a
 * pane's grip onto another pane to move it, tap a pane for its options.
 *
 * This file is the shell: it owns the tree edits (drops, resize, config) and
 * Save. The rest is composed —
 *  · useBoardVariants  named arrangements per page, one live (#942)
 *  · useBoardWidth     design at any width; the frame scales to fit (#942)
 *  · useBoardHidden    blocks hidden at a width → triggers (#2418)
 *  · BoardSheet        the bottom sheet UI
 *  · BoardHiddenBlocks edge triggers + the reveal overlay (shared with /site)
 */
import type { LayoutNode, LayoutTree, LayoutLeaf } from '@fyit/crouton-core/app/types/layout'
import {
  getNode, makeLeaf, dropBlock, applyPaneDrop, findNodePath,
  applySizes, setConfig, removeNode,
  type NodePath, type DropEdge,
} from '@fyit/crouton-layout/app/utils/layout-edit'
import { resolveLayoutAtWidth, removeBreakpoint } from '@fyit/crouton-layout/app/utils/layout-responsive'
import { editRoot } from '~/utils/board-empty'
import { expandGroups, collapseGroups, isGroup, ungroupAt } from '~/utils/board-groups'
import { BOARD_HIDDEN_KEY, isPaneHidden, type HiddenItem } from '~/utils/board-hidden'
import { useBoardDrag, type BoardDragPayload } from '~/utils/board-drag'
import { placeBlock, movePaneToTarget, type BoardTarget } from '~/utils/board-target'
import { paletteBlocksOf } from '~/utils/palette-blocks'
import { boardLayoutStores } from '~/utils/block-sources'
import { usePaletteMenu } from '~/utils/palette-menu'
import { LAYOUT_GAP_FALLBACK, LAYOUT_GAP_PX_KEY, readLayoutGap } from '@fyit/crouton-layout/app/utils/layout-gap'
import type { BuilderPage } from '~~/layers/builder/collections/pages/types'

definePageMeta({ middleware: ['auth'] })

const route = useRoute()
// List + Form blocks of one collection share which record is open (#2598).
provideCollectionSelections()
const pageId = computed(() => String(route.params.pageId))
const { items: pages } = await useCollectionQuery('builderPages')
const page = computed(() => (pages.value as BuilderPage[]).find(p => p.id === pageId.value) ?? null)
useHead({ title: () => `Builder · ${page.value?.title ?? 'Page'}` })

const { blocks, blocksList } = useCroutonLayoutBlocks()
const { payload: dragPayload, point: dragPoint, arm, onDrop: registerDrop, consumeClick } = useBoardDrag()

const selected = ref<NodePath | null>(null)
const sheetOpen = ref(false)

function starterRoot(): LayoutNode {
  return {
    type: 'split',
    direction: 'horizontal',
    children: [
      { type: 'leaf', blockId: 'artists-list', config: { collection: 'builderArtists', heading: 'Artists', layout: 'list' } },
      { type: 'leaf', blockId: 'artists-form', config: { collection: 'builderArtists', heading: 'Artist' } },
    ],
  }
}

// ── Variants + width ──────────────────────────────────────────────────────────
const {
  current, currentId, liveId, dirty, variantMenu, serializeBoard,
  renaming, renameDraft, finishRename,
} = useBoardVariants({ page, pageId, starterRoot, onSwitch: () => { selected.value = null } })

const boardEl = ref<HTMLElement | null>(null)
const { frameWidth, effWidth, scale, frameStyle, widthLabel, widthMenu: makeWidthMenu, onWidthDown } = useBoardWidth(boardEl)

// The layout gap (#5984): the frame has the page's padding once (`p-(--ui-layout-gap)`, like the
// served page's outermost renderer) and the board's panes don't pad again (BoardTree). The gap in
// px is read off that padding, so the board's handles (one gap wide) are counted in its floors.
const boardRootEl = ref<HTMLElement | null>(null)
const boardGapPx = ref(LAYOUT_GAP_FALLBACK)
watch(boardRootEl, (el) => { if (el) boardGapPx.value = readLayoutGap(el) })
provide(LAYOUT_GAP_PX_KEY, boardGapPx)

// ── The tree, resolved at the current width ───────────────────────────────────
// The variant's tree holds the base root + authored breakpoints (min-width locks
// upward). The board shows the resolution at `effWidth`; an edit writes to the
// breakpoint in view — or creates one at an explicit width.
const tree = computed<LayoutTree | null>(() => current.value?.tree ?? null)
const resolved = computed(() => (tree.value && effWidth.value ? resolveLayoutAtWidth(tree.value, effWidth.value) : null))
// The board edits the WORKING tree: a saved `nested` group is a marked split here,
// collapsed back in `writeRoot` (#3906, utils/board-groups.ts).
const root = computed<LayoutNode | null>(() => (resolved.value?.root ? expandGroups(resolved.value.root) : null))
const activeBp = computed<number | null>(() => resolved.value?.activeBreakpoint ?? null)
const breakpointList = computed(() => (tree.value?.breakpoints ?? []).map(b => b.minWidth))
const writeTarget = computed<number | null>(() => (frameWidth.value !== null ? effWidth.value : activeBp.value))

function setTree(next: LayoutTree) {
  if (!current.value) return
  current.value.tree = next
  dirty.value = true
}
// No root left ⇒ the board is empty (#3808); the first block on an empty board
// becomes its base layout — see `editRoot`.
function writeRoot(next: LayoutNode | null) {
  if (!current.value) return
  current.value.tree = editRoot(tree.value, next ? collapseGroups(next) : null, writeTarget.value)
  dirty.value = true
}
function resetBreakpoint() {
  if (tree.value && activeBp.value !== null) setTree(removeBreakpoint(tree.value, activeBp.value))
}
const widthMenu = makeWidthMenu({ list: breakpointList, active: activeBp, remove: resetBreakpoint })
// The splitters remount when the arrangement being edited changes, so they register
// their panels with the stored sizes instead of carrying the previous view's proportions.
const boardKey = computed(() => `${currentId.value}:${activeBp.value ?? 'base'}`)

// ── Layout stores ─────────────────────────────────────────────────────────────
// Every store copy the whole tree needs, held above all panes (#2599), so blocks on
// one page (Products + Order) read the same copy — one cart. BoardStoreScope updates
// in place as blocks are added or removed, so the copies that stay keep their cart.
const stores = computed(() => boardLayoutStores(tree.value, blocks.value))

// ── Hidden blocks → triggers ──────────────────────────────────────────────────
const { hiddenSet, hiddenItems, navItems, allHidden, toggleHidden, setRecipe }
  = useBoardHidden({ tree, resolved, root, blocks, writeTarget, effWidth, setTree, writeRoot })
const hiddenLayer = ref<{ open: (id: string) => void } | null>(null)
provide(BOARD_HIDDEN_KEY, { navItems, items: hiddenItems, open: id => hiddenLayer.value?.open(id) })

// ── Selection ─────────────────────────────────────────────────────────────────
const selectedNode = computed(() => (selected.value && root.value ? getNode(root.value, selected.value) : null))
const selectedLeaf = computed<LayoutLeaf | null>(() => (selectedNode.value?.type === 'leaf' ? selectedNode.value : null))
const selectedDef = computed(() => (selectedLeaf.value ? blocks.value[selectedLeaf.value.blockId] ?? null : null))
const selectedHidden = computed(() => !!selectedLeaf.value && isPaneHidden(selectedLeaf.value, hiddenSet.value))
const selectedGroup = computed(() => !!selectedNode.value && isGroup(selectedNode.value))

function onSelect(at: NodePath) {
  selected.value = at
  sheetOpen.value = true
}
// A hidden block has no pane to tap; the sheet's list selects it by its leaf.
function selectHidden(item: HiddenItem) {
  selected.value = findNodePath(root.value, item.leaf)
  sheetOpen.value = true
}
function setField(name: string, value: unknown) {
  if (!root.value || !selected.value || !selectedLeaf.value) return
  writeRoot(setConfig(root.value, selected.value, { ...(selectedLeaf.value.config ?? {}), [name]: value }))
}
function removeSelected() {
  if (!root.value || !selected.value) return
  writeRoot(removeNode(root.value, selected.value))
  selected.value = null
  sheetOpen.value = false
}
// Ungroup: the blocks stay where they are, only the group's frame goes (#3906).
function ungroupSelected() {
  if (!root.value || !selected.value) return
  writeRoot(ungroupAt(root.value, selected.value))
  selected.value = null
  sheetOpen.value = false
}

// ── Drops + resize ────────────────────────────────────────────────────────────
// Every new pane gets its own id (#2490) so it can be hidden apart from its twins.
function newLeaf(blockId: string): LayoutLeaf {
  const def = blocks.value[blockId]
  const leaf: LayoutLeaf = { ...makeLeaf(blockId, def), id: Math.random().toString(36).slice(2, 8) }
  // `makeLeaf` seeds the block's declared store `source` (#5206).
  return def?.defaultConfig ? { ...leaf, config: { ...def.defaultConfig } } : leaf
}

function onDrop(at: NodePath, edge: DropEdge, payload: BoardDragPayload, target: BoardTarget) {
  const r = root.value
  if (payload.kind === 'block') {
    if (!r) return writeRoot(newLeaf(payload.blockId))
    // Centre on a leaf swaps the block; an edge lands beside (flattening into a
    // parallel split, wrapping otherwise); the page's / a group's edge lands beside
    // the whole page / group (#3916).
    if (target.scope === 'pane' && edge === 'center') return writeRoot(dropBlock(r, at, payload.blockId, 'center', blocks.value[payload.blockId]))
    return writeRoot(placeBlock(r, target, newLeaf(payload.blockId)))
  }
  // Moving a pane: beside the target, or — a centre drop — grouped with it; a move
  // between two blocks of one group stays in it (#3906, `movePane`). A drop that
  // changes nothing writes nothing (no unsaved mark, no new breakpoint).
  if (!r) return
  const next = movePaneToTarget(r, payload.path, target)
  if (next !== r) writeRoot(next)
}
registerDrop(onDrop)

// reka reports the group layout on mount and whenever its panels re-register, not
// only on a drag — a report that changes nothing is ignored (it would otherwise
// dirty the board and, on a width/variant switch, feed stale proportions into the
// breakpoint just switched to).
// Hidden children arrive as undefined and keep their stored size (#3828).
function onResize(at: NodePath, sizes: (number | undefined)[]) {
  const r = root.value
  const split = r ? getNode(r, at) : null
  if (!r || !split || split.type !== 'split') return
  const same = split.children.every((c, i) => {
    const s = sizes[i]
    return s === undefined || Math.abs((c.defaultSize ?? 100 / split.children.length) - s) < 0.05
  })
  if (!same) writeRoot(applySizes(r, at, sizes as number[]))
}

// ── Palette strip: hold a chip, then drag it onto a pane edge; a tap adds beside the selection ──
function onChipDown(e: PointerEvent, blockId: string) {
  arm(e, { kind: 'block', blockId, label: blocks.value[blockId]?.name ?? blockId }, { holdMs: 250 })
}
function onChipClick(blockId: string) {
  if (consumeClick()) return
  const r = root.value
  if (!r) return writeRoot(newLeaf(blockId))
  // Below on a phone so columns don't get squeezed; to the right on a wide screen.
  const edge: DropEdge = import.meta.client && window.innerWidth < 640 ? 'bottom' : 'right'
  writeRoot(applyPaneDrop(r, { path: selected.value ?? [], edge }, newLeaf(blockId)))
}

// Grouped row (#3748): one chip per collection + Layout, each opening a menu of
// its blocks. Unlinked generic blocks stay registered but aren't offered here.
// Atomic blocks only (#2559): a compound block is a whole screen, its parts are offered instead.
const paletteGroups = computed(() => groupPaletteBlocks(paletteBlocksOf(blocksList.value)))
// Menu state (tap closes + adds; a held item's drag makes it see-through, then closes).
const { openGroup, dragging: menuDragging, setGroupOpen, onItemClick } = usePaletteMenu(dragPayload, onChipClick)

// ── Save ───────────────────────────────────────────────────────────────────────
const { update } = useCollectionMutation('builderPages')
const saveState = ref<'idle' | 'saving' | 'saved'>('idle')
async function saveBoard() {
  saveState.value = 'saving'
  try {
    await update(pageId.value, { board: serializeBoard() })
    dirty.value = false
    saveState.value = 'saved'
  }
  catch {
    saveState.value = 'idle'
  }
}
// ↗ shows the SAVED page, so pending edits are saved first — otherwise the served
// page is the last save and looks nothing like the board (owner-reported, #2490).
async function viewPage() {
  if (!page.value?.slug) return
  if (dirty.value) await saveBoard()
  if (dirty.value) return
  await navigateTo(`/site/${page.value.slug}`)
}
</script>

<template>
  <div class="flex h-dvh flex-col bg-default">
    <header class="flex items-center gap-2 overflow-x-auto border-b border-default px-2 py-1.5 [scrollbar-width:none]">
      <UButton icon="i-lucide-arrow-left" color="neutral" variant="ghost" size="sm" to="/builder" aria-label="Back to site" />
      <span class="min-w-0 truncate text-sm font-medium" data-handoff="page-badge">{{ page?.title ?? 'Page' }}</span>
      <UInput v-if="renaming" v-model="renameDraft" size="xs" autofocus class="w-28" data-handoff="variant-rename" @keyup.enter="finishRename" @blur="finishRename" />
      <UDropdownMenu v-else :items="variantMenu" :content="{ align: 'start' }">
        <UButton color="neutral" variant="soft" size="xs" :icon="currentId === liveId ? 'i-lucide-star' : 'i-lucide-circle-dashed'" :label="current?.name ?? 'A'" trailing-icon="i-lucide-chevron-down" data-handoff="variant-switch" />
      </UDropdownMenu>
      <UDropdownMenu :items="widthMenu" :content="{ align: 'start' }">
        <UButton color="neutral" variant="soft" size="xs" icon="i-lucide-move-horizontal" :label="widthLabel" class="touch-none select-none cursor-ew-resize" data-handoff="width-chip" @pointerdown="onWidthDown" />
      </UDropdownMenu>
      <UBadge v-if="activeBp !== null" color="primary" variant="subtle" size="xs" data-handoff="bp-badge">≥ {{ activeBp }}</UBadge>
      <UButton v-if="hiddenItems.length" size="xs" color="neutral" variant="soft" icon="i-lucide-eye-off" :label="String(hiddenItems.length)" aria-label="Hidden blocks" data-handoff="hidden-count" @click="sheetOpen = true" />
      <span class="flex-1" />
      <UButton icon="i-lucide-save" size="sm" :label="dirty ? 'Save' : 'Saved'" :loading="saveState === 'saving'" :disabled="!dirty && saveState !== 'saving'" data-handoff="board-save" @click="saveBoard" />
      <UButton icon="i-lucide-external-link" color="neutral" variant="ghost" size="sm" aria-label="View page" :disabled="!page?.slug || saveState === 'saving'" data-handoff="view-page" @click="viewPage" />
    </header>

    <!-- Palette strip: a chip per collection + Layout; its menu's blocks tap to add
         beside the selection, or hold-and-drag onto a pane edge. -->
    <nav class="flex gap-2 overflow-x-auto border-b border-default px-2 py-2" data-handoff="palette">
      <UPopover
        v-for="g in paletteGroups"
        :key="g.key"
        :open="openGroup === g.key"
        :content="{ align: 'start' }"
        :ui="{ content: menuDragging && openGroup === g.key ? 'opacity-0 pointer-events-none' : '' }"
        @update:open="setGroupOpen(g.key, $event)"
      >
        <button
          type="button"
          class="board-chip flex shrink-0 items-center gap-1.5 rounded-full border border-default bg-elevated px-3 py-1.5 text-xs select-none"
          :data-group="g.key"
        >
          <UIcon :name="g.icon" class="size-3.5" />
          {{ g.label }}
          <UIcon name="i-lucide-chevron-down" class="size-3 text-muted" />
        </button>
        <template #content>
          <ul class="flex min-w-36 flex-col p-1" :data-handoff="`palette-menu-${g.key}`">
            <li v-for="item in g.items" :key="item.blockId">
              <button
                type="button"
                class="board-chip flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm hover:bg-elevated cursor-grab active:cursor-grabbing select-none"
                :data-block="item.blockId"
                @pointerdown="onChipDown($event, item.blockId)"
                @click="onItemClick(item.blockId)"
              >
                <UIcon :name="item.icon" class="size-4" />
                {{ item.label }}
              </button>
            </li>
          </ul>
        </template>
      </UPopover>
    </nav>

    <!-- One store scope for every pane and the hidden-blocks layer (#2599): each pane
         renders through its own renderer, which would otherwise make a private store
         copy — so Products and Order would each get their own cart. No :key: it
         updates in place, so adding a block keeps the items already in the cart. -->
    <BoardStoreScope :stores="stores">
    <!-- Board: the page at the chosen width, scaled to fit when wider than the screen. -->
    <main ref="boardEl" class="relative min-h-0 flex-1 overflow-hidden" data-handoff="board">
      <div v-if="root && allHidden" class="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
        Everything on this page is hidden at this width — use the triggers, or tap the eye-off count to show blocks again.
      </div>
      <div v-else-if="root" class="board-frame" :class="{ 'board-frame--scaled': scale < 1 }" :style="frameStyle" :data-width="effWidth" data-board-frame>
        <div ref="boardRootEl" data-board-root class="w-full p-(--ui-layout-gap)">
          <BoardTree :key="boardKey" :node="root" :selected="selected" :hidden="hiddenSet" @resize="onResize" @select="onSelect" />
        </div>
      </div>
      <div v-else class="flex h-full items-center justify-center p-6 text-center text-sm text-muted" data-handoff="board-pane" data-path="">
        Empty page — drag a block here, or tap one above.
      </div>
    </main>

    <!-- What you're carrying, following the finger. Not part of the tree. -->
    <div
      v-if="dragPayload && dragPoint"
      class="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-full bg-primary px-3 py-1 text-xs font-medium text-inverted shadow-lg"
      :style="{ left: `${dragPoint.x}px`, top: `${dragPoint.y - 12}px` }"
      data-handoff="drag-label"
    >
      {{ dragPayload.label }}
    </div>

    <BoardHiddenBlocks ref="hiddenLayer" :items="hiddenItems" />
    </BoardStoreScope>

    <BoardSheet
      v-model:open="sheetOpen"
      :selected="selected"
      :leaf="selectedLeaf"
      :def="selectedDef"
      :hidden="selectedHidden"
      :group="selectedGroup"
      :hidden-items="hiddenItems"
      @set-field="setField"
      @toggle-hidden="toggleHidden"
      @set-recipe="setRecipe"
      @remove="removeSelected"
      @ungroup="ungroupSelected"
      @select-hidden="selectHidden"
    />

    <!-- The bar for a page / group target (#3916), outside <main> so the frame's scaling doesn't apply. -->
    <BoardDropBar />
  </div>
</template>

<style scoped>
/* The board is content-height like the served page (#3865): the frame scrolls as one page. */
.board-frame { position: absolute; left: 0; top: 0; overflow-y: auto; background: var(--ui-bg); }
.board-frame--scaled { outline: 1px solid var(--ui-border); box-shadow: 0 0 0 9999px color-mix(in oklch, var(--ui-bg-elevated) 70%, transparent); }
/* Chips scroll horizontally on a swipe; a held chip becomes a drag (pointer events). */
.board-chip { touch-action: pan-x; -webkit-touch-callout: none; }
</style>
