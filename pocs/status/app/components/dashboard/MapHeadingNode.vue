<script setup lang="ts">
// A section heading on the Map tab (#5872, #5918): the initiative's title, then how many epics and tickets the
// section holds. One line, no box, no handles, not clickable. A heading of the parked part reads
// "<title> · parked · <counts>" and is dimmed like the parked nodes.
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
  <div class="pointer-events-none truncate" :class="{ 'opacity-60': data.parked }">
    <span class="text-sm font-semibold text-muted">{{ data.title }}</span><span v-if="data.parked" class="text-sm text-muted"> · parked</span><span v-if="parts" class="text-sm text-muted"> · {{ parts }}</span>
  </div>
</template>
