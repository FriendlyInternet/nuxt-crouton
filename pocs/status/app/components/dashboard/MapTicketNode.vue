<script setup lang="ts">
// A ticket on the Map tab (#5749): the Pipeline card at the layout's fixed card size.
// Its status is a small grey icon left of the number, never a word (#6071, `mapStatus`): a blinking dot for
// running, a pause for on hold, a lock for waits on another ticket, an hourglass for in line, a check for
// done today; not started shows none. What waits on him is one yellow hand with "Waits on you" under the title.
// Then the badges, in this order: "To test" (green), red check, draft PR, chat and (last, from PipelineCard) its area.
// The card is a fixed size, so what does not fit is cut from the end: the badges that matter come first (#5994).
// The words for every icon are in the opened card. Vue Flow passes the node's `data` (built by mapLayout).
// The handles only anchor the connector lines: not connectable, not visible. A parked card is dimmed (#5777).
// The card is a button, not a link: a tap reaches CroutonFlow's nodeClick and MapTab opens it in place (#5895).
import { Handle, Position } from '@vue-flow/core'
import { CARD_H, CARD_W, statusTone } from '~/utils/map-layout'
import type { FlowNode } from '~/utils/map-layout'
import { chatHex } from '~/utils/chat-colors'

// Vue Flow also passes id, position, events…; only `data` is used, none of it lands on the DOM.
defineOptions({ inheritAttrs: false })
const props = defineProps<{ data: FlowNode['data'] }>()

const dot = computed(() => chatHex(props.data.chat))
// The red check is drawn in the slot (first), so PipelineCard must not draw it again.
const item = computed(() => ({ ...props.data, pkg: props.data.labels.area, checksRed: false }))
// "To test" is the green badge, so it is no icon.
const icons = computed(() => props.data.status.filter(s => s.icon && s.kind !== 'test'))
const toTest = computed(() => props.data.status.some(s => s.kind === 'test'))
const you = computed(() => statusTone(props.data) === 'you')
</script>

<template>
  <div :class="{ 'opacity-60': data.parked }" :style="{ width: `${CARD_W}px`, height: `${CARD_H}px` }">
    <Handle type="target" :position="Position.Top" :connectable="false" class="opacity-0" />
    <DashboardPipelineCard :item="item" fill :link="false">
      <template #lead>
        <UIcon
          v-for="s in icons"
          :key="s.kind"
          :name="s.icon!"
          class="size-3.5 shrink-0 text-muted"
          :class="{ 'animate-pulse motion-reduce:animate-none': s.kind === 'running' }"
          role="img"
          :aria-label="s.label"
        />
      </template>
      <template #line>
        <span v-if="you" class="mt-1 flex items-center gap-1 text-xs text-default"><UIcon name="i-lucide-hand" class="size-3.5 shrink-0 text-warning" aria-hidden="true" />Waits on you</span>
      </template>
      <UBadge v-if="toTest" color="success" variant="subtle" size="sm">To test</UBadge>
      <UBadge v-if="data.checksRed" color="error" variant="subtle" size="sm" icon="i-lucide-circle-x">red check</UBadge>
      <UBadge v-if="data.prDraft && data.prNumber" color="neutral" variant="subtle" size="sm">draft PR #{{ data.prNumber }}</UBadge>
      <UBadge v-if="data.chat" color="neutral" variant="outline" size="sm">
        <span class="size-2 rounded-full" :style="{ backgroundColor: dot ?? undefined }" />{{ data.chat }}
      </UBadge>
    </DashboardPipelineCard>
    <Handle type="source" :position="Position.Bottom" :connectable="false" class="opacity-0" />
  </div>
</template>
