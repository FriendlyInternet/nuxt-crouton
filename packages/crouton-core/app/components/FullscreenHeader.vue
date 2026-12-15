<script setup lang="ts">
/**
 * The top row of a full-screen pop-up (#5197): a fixed ← back arrow, the title,
 * and optional buttons at the right end. No border (the UModal content's
 * divide-y draws the line) and no safe-area padding (the modal content owns it).
 */
defineProps<{
  /** The title shown next to the back arrow (truncated when too long) */
  title: string
}>()

const emit = defineEmits<{
  /** The back arrow was clicked — close the pop-up */
  back: []
}>()

defineSlots<{
  /** Optional buttons at the right end of the row */
  actions?: () => unknown
}>()

const { t } = useT()
</script>

<template>
  <div class="shrink-0 flex items-center gap-1 h-10 px-2">
    <UButton
      variant="ghost"
      color="neutral"
      icon="i-lucide-arrow-left"
      size="sm"
      class="shrink-0"
      :aria-label="t('common.back')"
      @click="emit('back')"
    />
    <span class="flex-1 min-w-0 truncate text-sm font-semibold">{{ title }}</span>
    <div v-if="$slots.actions" class="shrink-0 flex items-center gap-1">
      <slot name="actions" />
    </div>
  </div>
</template>
