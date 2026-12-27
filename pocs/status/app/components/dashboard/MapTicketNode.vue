<script setup lang="ts">
// A ticket on the Map tab (#5749): the Pipeline card at the layout's fixed card size, with badges for
// its status, a draft PR, its area and its chat. Vue Flow passes the node's `data` (built by mapLayout).
// The handles only anchor the connector lines: not connectable, not visible. A parked card is dimmed (#5777).
// The card is a button, not a link: a tap reaches CroutonFlow's nodeClick and MapTab opens it in place (#5895).
import { Handle, Position } from '@vue-flow/core'
import { CARD_H, CARD_W } from '~/utils/map-layout'
import type { FlowNode } from '~/utils/map-layout'
import { chatHex } from '~/utils/chat-colors'

// Vue Flow also passes id, position, events…; only `data` is used, none of it lands on the DOM.
defineOptions({ inheritAttrs: false })
const props = defineProps<{ data: FlowNode['data'] }>()

const dot = computed(() => chatHex(props.data.chat))
const item = computed(() => ({ ...props.data, pkg: props.data.labels.area }))
</script>

<template>
  <div :class="{ 'opacity-60': data.parked }" :style="{ width: `${CARD_W}px`, height: `${CARD_H}px` }">
    <Handle type="target" :position="Position.Top" :connectable="false" class="opacity-0" />
    <DashboardPipelineCard :item="item" fill :link="false">
      <UBadge :color="data.labels.blocked ? 'error' : 'neutral'" variant="subtle" size="sm">{{ data.statusText }}</UBadge>
      <UBadge v-if="data.prDraft && data.prNumber" color="neutral" variant="outline" size="sm">draft PR #{{ data.prNumber }}</UBadge>
      <UBadge v-if="data.chat" color="neutral" variant="outline" size="sm">
        <span class="size-2 rounded-full" :style="{ backgroundColor: dot ?? undefined }" />{{ data.chat }}
      </UBadge>
    </DashboardPipelineCard>
    <Handle type="source" :position="Position.Bottom" :connectable="false" class="opacity-0" />
  </div>
</template>
