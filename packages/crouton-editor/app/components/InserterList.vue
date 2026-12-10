<script setup lang="ts">
/**
 * The grouped block list inside CroutonEditorBlocks' phone sheet (#4614).
 * Presentational only: CroutonEditorBlocks owns the search, grouping and insert.
 */
import type { BlockInserterGroup, BlockSuggestionItem } from '../utils/block-inserter'

defineProps<{
  groups: BlockInserterGroup[]
  emptyLabel: string
}>()

const emit = defineEmits<{
  choose: [item: BlockSuggestionItem]
}>()
</script>

<template>
  <div
    v-for="group in groups"
    :key="group.category"
    role="group"
    :aria-label="group.category"
  >
    <p class="px-1 pt-2 pb-1 text-xs font-medium uppercase tracking-wider text-muted">
      {{ group.category }}
    </p>
    <UButton
      v-for="item in group.items"
      :key="item.command"
      color="neutral"
      variant="ghost"
      block
      class="min-h-11 justify-start gap-3 px-1 py-2 text-start"
      @click="emit('choose', item)"
    >
      <span class="size-9 shrink-0 flex items-center justify-center rounded-lg border border-default bg-elevated">
        <UIcon
          :name="item.icon || 'i-lucide-square'"
          class="size-5 text-muted"
        />
      </span>
      <span class="min-w-0">
        <span class="block text-sm text-highlighted">{{ item.label }}</span>
        <span
          v-if="item.description"
          class="block text-xs text-muted"
        >{{ item.description }}</span>
      </span>
    </UButton>
  </div>
  <p
    v-if="groups.length === 0"
    class="py-6 text-center text-sm text-muted"
  >
    {{ emptyLabel }}
  </p>
</template>
