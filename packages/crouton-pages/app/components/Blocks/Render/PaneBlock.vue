<script setup lang="ts">
/**
 * CroutonPagesBlocksRenderPaneBlock — the bridge block (#716).
 *
 * A `paneBlock` is an ordinary TipTap content block that sits in the page
 * document flow, but instead of rendering prose it hosts a *pane layout*: its
 * `attrs.layout` is a `LayoutTree` (the same "layout is data" shape the standalone
 * layout engine persists), and we delegate rendering to crouton-layout's
 * `CroutonLayoutResponsiveRenderer`, which composes `croutonLayoutBlocks` surfaces
 * and applies the tree's authored `breakpoints` (#4762). With no `width` prop it
 * takes the server-drawn container-query path (#4772): each breakpoint follows
 * the block's own width, straight from the server, with no jump on load. It sits
 * in a `CroutonLayoutStoreScope` built from the tree's `sources` (store options)
 * and its leaves' sources with block defaults filled in (`withDefaultSources`,
 * #5206), re-keyed when the source list changes so the editor's live preview
 * never keeps stale stores.
 *
 * This is what makes "a pane can live inside a page" true without a new page type
 * or a new persistence path — the pane tree serializes into the page's existing
 * `content` JSON like any other block.
 *
 * Security: `attrs.layout` is untrusted page content. We run it through the pure
 * `sanitizeLayoutTree` shape gate (auto-imported from crouton-core) before it
 * reaches the renderer; the renderer then allowlists each leaf's `blockId`
 * against the registry and sanitizes per-block config. An invalid tree renders a
 * safe fallback, never an arbitrary component.
 *
 * Saved blocks (#6081): an injected `PANE_LAYOUT_FOLLOW_KEY` function (the editor's
 * preview provides one) brings each saved block up to date before the shape gate.
 * Without it the layout is drawn as stored; this block never loads rows itself.
 */
import { computed, inject } from 'vue'
import { PANE_LAYOUT_FOLLOW_KEY } from '../../../utils/pane-layout-follow-key'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { collectDrawnLayoutStores } from '@fyit/crouton-layout/app/utils/layout-sources'
import { foldsToButtons } from '@fyit/crouton-layout/app/utils/layout-folds'
import { paneBlockGrows, paneBlockHeightStyle } from '../../../utils/pane-block-height'

interface Props {
  /** Block attrs from the TipTap doc — carries `layout` (LayoutTree) + optional `height`. */
  attrs?: Record<string, any>
  isFirst?: boolean
}
const props = defineProps<Props>()

// Validated tree (or null → fallback). `sanitizeLayoutTree` is the crouton-core
// shape guard; its return type (LayoutTree | null) is inferred via auto-import.
// On pages a saved fold is a button at the same widths (`foldsToButtons`, #5832).
const follow = inject(PANE_LAYOUT_FOLLOW_KEY, (l: unknown) => l)
const tree = computed(() => foldsToButtons(sanitizeLayoutTree(follow(props.attrs?.layout))))

// The layout block registry (the same slice `useCroutonLayoutBlocks` reads; that
// composable is not auto-imported in this package's own build).
const appConfig = useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }

// One store copy per source the tree names, with its `sources` options (#3650). A
// leaf with no `source` counts as its block's declared one (#5206), so a Calendar
// placed without a source still gets the bookings store. Only what is drawn counts
// (#5264): a checkpoint root of another shape is never drawn, so it asks for nothing.
const stores = computed(() => (tree.value
  ? collectDrawnLayoutStores(tree.value, appConfig.croutonLayoutBlocks ?? {})
  : []))
const storesKey = computed(() => stores.value.map(s => s.source).join('|'))

// Pane layouts need an explicit height in document flow (Splitter panes are
// height-driven). Px is clamped to 160–2000, `'screen'` follows the screen height;
// one rule shared with the editor (`paneBlockHeightStyle`, #5286). `'content'` (« Grow
// with content ») has no fixed height: the layout draws content-height in normal page
// flow (#983, not bounded) and the page itself scrolls.
const grows = computed(() => paneBlockGrows(props.attrs?.height))
const heightStyle = computed(() => paneBlockHeightStyle(props.attrs?.height))
</script>

<template>
  <div
    v-if="tree"
    class="pane-block rounded-xl border border-default"
    :class="{ 'overflow-hidden': !grows }"
    :style="heightStyle ? { height: heightStyle } : undefined"
    :data-pane-height="heightStyle ?? 'content'"
  >
    <!-- View mode: a published page is served, not authored — render at the
         breakpoint-resolved sizes with no draggable dividers (#937, #4762).
         Bounded (#5222): this box has a fixed height, so the layout fills it and
         each pane's block scrolls inside its pane instead of being cut off.
         « Grow with content » (#5286) is not bounded: normal page-flow render. -->
    <!-- runtime-cost-ok: the key changes only when the set of store sources changes, and the scope reads its stores once at setup so it must rebuild -->
    <CroutonLayoutStoreScope :key="storesKey" :stores="stores">
      <CroutonLayoutResponsiveRenderer :tree="tree" :interactive="false" :bounded="!grows" />
    </CroutonLayoutStoreScope>
  </div>

  <!-- Invalid / missing layout tree — safe, legible fallback (never a raw error) -->
  <div
    v-else
    class="pane-block-empty flex items-center justify-center rounded-xl border border-dashed border-default p-8 text-sm text-muted text-center"
  >
    <span>
      <UIcon name="i-lucide-layout-template" class="size-6 mb-2 mx-auto block" />
      {{ $t('pages.paneBlock.invalid', 'This pane layout could not be rendered.') }}
    </span>
  </div>
</template>
