<script setup lang="ts">
// The map page's "Waits on you" strip (#6002): one row above the map with one yellow pill per ticket or epic
// that has an open question for the owner (pills from mapStrip, app/utils/map-strip.ts). The row scrolls
// sideways and always keeps its height. A tap emits `pick` with the pill's key; MapTab decides what it does.
// "Waits on you · <n>" shows only with pills; without, only the line from stripEmptyLine (#6028).
import { stripEmptyLine, type MapPill, type StripLoadState } from '~/utils/map-strip'

const props = defineProps<{
  pills: MapPill[]
  state: StripLoadState
}>()
defineEmits<{ pick: [key: string] }>()

const empty = computed(() => stripEmptyLine(props.pills.length, props.state))
function ariaLabel(p: MapPill) {
  const name = `#${p.number} ${p.title}`
  if (p.nodeId === null) return `${name}, open the question`
  return p.count > 1 ? `${name}, ${p.count} questions, show on the map` : `${name}, show on the map`
}
</script>

<template>
  <div class="flex h-6 items-center gap-2 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
    <span v-if="pills.length" class="shrink-0 text-xs text-muted">Waits on you · {{ pills.length }}</span>
    <p v-if="empty" class="shrink-0 text-xs" :class="empty.error ? 'text-error' : 'text-muted'">{{ empty.text }}</p>
    <UButton
      v-for="p in pills"
      :key="p.key"
      color="warning"
      variant="subtle"
      size="xs"
      class="shrink-0 rounded-full"
      :aria-label="ariaLabel(p)"
      @click="$emit('pick', p.key)"
    >
      <span class="max-w-48 truncate">#{{ p.number }} {{ p.title }}</span>
      <template v-if="p.count > 1" #trailing>
        <span class="shrink-0">· {{ p.count }}</span>
      </template>
    </UButton>
  </div>
</template>
