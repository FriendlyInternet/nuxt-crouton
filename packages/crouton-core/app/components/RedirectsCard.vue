<script setup lang="ts">
/**
 * CroutonRedirectsCard — one redirect as a compact row: `from → to`, the status
 * code and whether it's active. CroutonCollection picks it up by name for the
 * `croutonRedirects` collection in its list/grid layouts, so CroutonRedirectsList
 * reads well on a phone (#4636).
 */
import { inject } from 'vue'
import type { GridSize } from '../types/table'
import { CROUTON_ITEM_ACTION_KEY } from '../types/table'

interface Props {
  item: any
  layout: 'list' | 'grid'
  collection: string
  /** Grid size variant (only used when layout='grid') */
  size?: GridSize
  /** When true, hides action buttons (stateless/preview mode) */
  stateless?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  size: 'comfortable',
  stateless: false
})

// Item action: use provided handler (inline-aware) or fall back to crouton.open()
const itemAction = inject(CROUTON_ITEM_ACTION_KEY, undefined)
const crouton = useCrouton()

function handleEdit() {
  if (itemAction) itemAction('update', [props.item.id])
  else crouton?.open('update', props.collection, [props.item.id])
}

function handleDelete() {
  if (itemAction) itemAction('delete', [props.item.id])
  else crouton?.open('delete', props.collection, [props.item.id])
}
</script>

<template>
  <div
    class="group flex items-center gap-3 min-w-0"
    :class="layout === 'grid' && 'rounded-lg border border-default p-3'"
  >
    <div class="flex-1 min-w-0 flex items-center gap-1 font-mono text-sm">
      <span class="truncate min-w-0">{{ item.fromPath }}</span>
      <span
        class="text-dimmed shrink-0"
        aria-hidden="true"
      >&rarr;</span>
      <span class="truncate min-w-0">{{ item.toPath }}</span>
    </div>
    <UBadge
      :color="item.statusCode === '301' ? 'primary' : 'warning'"
      variant="subtle"
      size="sm"
      class="shrink-0"
    >
      {{ item.statusCode }}
    </UBadge>
    <CroutonBoolean
      :value="item.isActive"
      class="shrink-0"
    />
    <CroutonItemButtonsMini
      v-if="!stateless"
      delete
      update
      :item-name="item.fromPath"
      class="opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:opacity-100 transition-opacity shrink-0"
      @delete="handleDelete"
      @update="handleEdit"
    />
  </div>
</template>
