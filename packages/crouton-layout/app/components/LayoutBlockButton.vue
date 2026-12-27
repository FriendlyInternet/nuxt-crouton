<script setup lang="ts">
/**
 * CroutonLayoutBlockButton (#5687) — layout blocks drawn as small buttons, at the widths
 * their layout's `buttons` list says (published path). Both renderers draw it: a view split
 * puts the items just before their block's pane (flex siblings — no wrapper, or a
 * `display: contents` group in a bounded split, #5687), the responsive renderer passes `row`
 * to get one wrapping row (nothing when there are no items).
 *
 * Each item is its own `[data-crouton-button]` element carrying the caller's hide classes,
 * holding the registry's icon + name, `neutral` / `soft`, `aria-haspopup="dialog"`. A tap
 * opens the item's leaf through `LAYOUT_BUTTON_OPEN_KEY` (published path only, #5688);
 * elsewhere (or with `inertBlocks`) it does nothing. It never emits `expand`. The editors'
 * frame (a given `width`, #5689) draws it too, `inert` there. An id the
 * registry does not know draws the same fallback text as an unknown leaf, not a button.
 */
import { computed, inject, ref } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import type { LayoutLeaf } from '@fyit/crouton-core/app/types/layout'
import { LAYOUT_BUTTON_OPEN_KEY, LAYOUT_INERT_BLOCKS_KEY } from '../composables/useCroutonLayoutResponsive'

export interface LayoutBlockButtonItem {
  key: string
  /** A `croutonLayoutBlocks` id. */
  blockId: string
  /** The item's classes (per-band hide classes). */
  class?: string
  /** The item's inline style. */
  style?: string
  /** Editor frame (#5468, #5689): the button takes no tap/focus (`inert`, no pointer events). */
  inert?: boolean
  /** The plan's own leaf (by reference) — opened on tap (#5688). */
  leaf?: LayoutLeaf
}

withDefaults(defineProps<{
  items: LayoutBlockButtonItem[]
  /** Wrap the items in one wrapping row (the responsive renderer's root buttons). */
  row?: boolean
  /** The row's classes (per-band hide classes, the outer padding #5851); only with `row`. */
  rowClass?: string
  /**
   * A stacked split's group classes (#5687): wraps the items in one `display: contents`
   * element (no effect on layout) that the split's stacked rule turns into a wrapping row.
   */
  group?: string
}>(), { row: false, rowClass: '', group: '' })

const openButton = inject(LAYOUT_BUTTON_OPEN_KEY, computed(() => null))
const inert = inject(LAYOUT_INERT_BLOCKS_KEY, ref(false))

/** Published path only: open the item's leaf; null key or inert → nothing. */
function tap(item: LayoutBlockButtonItem) {
  if (inert.value || !item.leaf) return
  openButton.value?.(item.leaf)
}

const { blocks, resolveComponentName } = useCroutonLayoutBlocks()
const { t } = useT()

// Allowlisted like a leaf: only a registered id becomes a button.
function known(blockId: string): boolean {
  return resolveComponentName(blockId) != null
}
function label(blockId: string): string {
  return blocks.value[blockId]?.name || blockId
}
function icon(blockId: string): string | undefined {
  return blocks.value[blockId]?.icon || undefined
}

/** The item element's attributes: its classes + style, and (editor frame) `inert`. */
function itemAttrs(item: LayoutBlockButtonItem): Record<string, unknown> {
  if (!item.inert) return { class: item.class, style: item.style }
  return { class: [item.class, 'pointer-events-none select-none'], style: item.style, inert: true }
}

const [DefineItem, ReuseItem] = createReusableTemplate<{ item: LayoutBlockButtonItem }>()
</script>

<template>
  <DefineItem v-slot="{ item }">
    <div
      data-crouton-button
      v-bind="itemAttrs(item)"
    >
      <UButton
        v-if="known(item.blockId)"
        type="button"
        color="neutral"
        variant="soft"
        size="sm"
        :icon="icon(item.blockId)"
        :label="label(item.blockId)"
        aria-haspopup="dialog"
        @click="tap(item)"
      />
      <div
        v-else
        class="flex items-center justify-center p-4 text-sm text-error text-center"
      >
        {{ t('layout.block.unknownBlock') }}&nbsp;<code>{{ item.blockId }}</code>
      </div>
    </div>
  </DefineItem>
  <div
    v-if="row && items.length"
    data-crouton-button-row
    class="flex flex-wrap content-start items-start gap-(--ui-layout-gap)"
    :class="rowClass"
  >
    <ReuseItem
      v-for="item in items"
      :key="item.key"
      :item="item"
    />
  </div>
  <div
    v-else-if="group && items.length"
    data-crouton-button-group
    :class="group"
    style="display:contents"
  >
    <ReuseItem
      v-for="item in items"
      :key="item.key"
      :item="item"
    />
  </div>
  <template v-else-if="!row && !group">
    <ReuseItem
      v-for="item in items"
      :key="item.key"
      :item="item"
    />
  </template>
</template>
