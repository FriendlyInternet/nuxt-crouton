<script setup lang="ts">
// A column heading on the Map tab (#5872): the initiative's title, then how many epics and tickets the
// column holds. One line, no box, no handles, not clickable.
import type { HeadingNode } from '~/utils/map-layout'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ data: HeadingNode['data'] }>()

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const parts = computed(() => [
  props.data.epics ? plural(props.data.epics, 'epic') : '',
  props.data.tickets ? plural(props.data.tickets, 'ticket') : ''
].filter(Boolean).join(', '))
</script>

<template>
  <div class="pointer-events-none truncate">
    <span class="text-sm font-semibold text-muted">{{ data.title }}</span><span v-if="parts" class="text-sm text-muted"> · {{ parts }}</span>
  </div>
</template>
