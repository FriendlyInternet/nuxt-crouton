<script setup lang="ts">
// An epic (or any issue with shown children) on the Map tab (#5749): a grey patch (half-transparent `bg-muted/50`,
// so a box inside a box is one shade further from the ground), no outline, no chat colour (#6048), with
// the number, "To test", the title and the progress bar. Its cards and inner
// groups are separate Vue Flow child nodes drawn inside it; the box fills the size mapLayout gave it.
// Status as on a card (#6071): a small grey icon before the number only when it is on hold (pause) or waits on
// another ticket (lock), never its cards' icons; when it waits on him, the yellow hand with "Waits on you" under the title.
// The handles only anchor the connector lines: not connectable, not visible. A parked box is dimmed (#5777).
// The number is a button (its keyboard way in): a tap on the box opens it in place, the GitHub link is in there (#5895).
import { Handle, Position } from '@vue-flow/core'
import { statusTone } from '~/utils/map-layout'
import type { FlowNode } from '~/utils/map-layout'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ data: FlowNode['data'] }>()

const tone = computed(() => statusTone(props.data))
const icons = computed(() => props.data.status.filter(s => s.icon && (s.kind === 'hold' || s.kind === 'waits')))
</script>

<template>
  <div class="size-full rounded-lg bg-muted/50 p-3" :class="{ 'opacity-60': data.parked }">
    <Handle type="target" :position="Position.Top" :connectable="false" class="opacity-0" />
    <div class="flex flex-wrap items-center gap-1 text-xs">
      <UIcon
        v-for="s in icons"
        :key="s.kind"
        :name="s.icon!"
        class="size-3.5 shrink-0 text-muted"
        role="img"
        :aria-label="s.label"
      />
      <ULink as="button" raw class="font-medium text-highlighted hover:underline">#{{ data.number }}</ULink>
      <UBadge v-if="data.labels.toTest" color="success" variant="subtle" size="sm">To test</UBadge>
    </div>
    <p class="mt-1 line-clamp-2 text-sm/5 font-semibold">{{ data.title }}</p>
    <span v-if="tone === 'you'" class="mt-1 flex items-center gap-1 text-xs text-default"><UIcon name="i-lucide-hand" class="size-3.5 shrink-0 text-warning" aria-hidden="true" />Waits on you</span>
    <div v-if="data.progress" class="mt-1 flex items-center gap-2 text-xs text-muted">
      <UProgress v-if="data.progress.total" :model-value="data.progress.done" :max="data.progress.total" color="neutral" size="sm" class="flex-1" />
      <span class="shrink-0">{{ data.progress.total ? `${data.progress.done} of ${data.progress.total} done` : 'no tickets yet' }}</span>
    </div>
    <Handle type="source" :position="Position.Bottom" :connectable="false" class="opacity-0" />
  </div>
</template>
