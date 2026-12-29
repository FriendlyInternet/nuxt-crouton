<script setup lang="ts">
// An epic (or any issue with shown children) on the Map tab (#5749): a box in its chat's colour with
// the number, chat, "To test", what it waits on, the title and the progress bar. Its cards and inner
// groups are separate Vue Flow child nodes drawn inside it; the box fills the size mapLayout gave it.
// The handles only anchor the connector lines: not connectable, not visible. A parked box is dimmed (#5777).
// The number is a button (its keyboard way in): a tap on the box opens it in place, the GitHub link is in there (#5895).
import { Handle, Position } from '@vue-flow/core'
import { statusTone } from '~/utils/map-layout'
import type { FlowNode } from '~/utils/map-layout'
import { chatHex } from '~/utils/chat-colors'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ data: FlowNode['data'] }>()

const hex = computed(() => chatHex(props.data.chat))
// A light tint of the chat colour; neutral border and background when no chat holds it.
const box = computed(() => (hex.value ? { borderColor: hex.value, backgroundColor: `color-mix(in srgb, ${hex.value} 8%, transparent)` } : {}))
// The status badge shows only for "Waits on you" (yellow), "On hold" and "Waits on #n" (grey), never red (#5994).
const tone = computed(() => statusTone(props.data))
const waits = computed(() => tone.value !== 'plain' || props.data.statusText.startsWith('Waits on'))
</script>

<template>
  <div class="size-full rounded-lg border-2 border-default bg-muted/40 p-3" :class="{ 'opacity-60': data.parked }" :style="box">
    <Handle type="target" :position="Position.Top" :connectable="false" class="opacity-0" />
    <div class="flex flex-wrap items-center gap-1 text-xs">
      <ULink as="button" raw class="font-medium text-highlighted hover:underline">#{{ data.number }}</ULink>
      <UBadge v-if="data.chat" color="neutral" variant="outline" size="sm">
        <span class="size-2 rounded-full" :style="{ backgroundColor: hex ?? undefined }" />{{ data.chat }}
      </UBadge>
      <UBadge v-if="data.labels.toTest" color="success" variant="subtle" size="sm">To test</UBadge>
      <UBadge v-if="waits" :color="tone === 'you' ? 'warning' : 'neutral'" variant="subtle" size="sm">{{ data.statusText }}</UBadge>
      <UBadge v-if="data.waitsText" color="neutral" variant="outline" size="sm">{{ data.waitsText }}</UBadge>
    </div>
    <p class="mt-1 line-clamp-2 text-sm/5 font-semibold">{{ data.title }}</p>
    <div v-if="data.progress" class="mt-1 flex items-center gap-2 text-xs text-muted">
      <UProgress v-if="data.progress.total" :model-value="data.progress.done" :max="data.progress.total" size="sm" class="flex-1" />
      <span class="shrink-0">{{ data.progress.total ? `${data.progress.done} of ${data.progress.total} done` : 'no tickets yet' }}</span>
    </div>
    <Handle type="source" :position="Position.Bottom" :connectable="false" class="opacity-0" />
  </div>
</template>
