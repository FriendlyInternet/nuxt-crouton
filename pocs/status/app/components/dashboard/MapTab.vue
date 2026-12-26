<script setup lang="ts">
// Map tab (#5749): the open work on one canvas you drag and pinch. Epics are boxes (MapGroupNode),
// tickets are cards (MapTicketNode), a line with an arrow runs from a ticket to the one waiting on it.
// The page fetches GET /api/status/map and re-reads it every 30 s while visible; the pure mapLayout
// (utils/map-layout.ts) works out what shows and where. Read-only: nothing drags, nothing connects.
import type { Component } from 'vue'
import type { Edge } from '@vue-flow/core'
import { mapLayout } from '~/utils/map-layout'
import type { MapViewNode } from '~/utils/dashboard'

const props = defineProps<{ error?: string | null, pending: boolean, nodes: MapViewNode[] | null }>()

const nodeTypeComponents = {
  mapGroup: { component: resolveComponent('DashboardMapGroupNode') as Component, isContainer: true },
  mapTicket: { component: resolveComponent('DashboardMapTicketNode') as Component }
}

const layout = computed(() => mapLayout(props.nodes ?? []))
// mapLayout's edges are Vue Flow edges typed locally (its 'arrowclosed' is MarkerType.ArrowClosed).
const edges = computed(() => layout.value.edges as unknown as Edge[])
const counts = computed(() => {
  const c = layout.value.counts
  return `${c.parkedEpics} parked ${c.parkedEpics === 1 ? 'epic' : 'epics'} and ${c.parkedTickets} parked ${c.parkedTickets === 1 ? 'ticket' : 'tickets'} are not shown. ${c.other} other ${c.other === 1 ? 'issue is' : 'issues are'} not shown.`
})

// Start view: the column fills the canvas width with its top at the top, so the running work shows
// first (fitting the whole board would shrink ~20 stacked groups to unreadable). CroutonFlow frames
// this rectangle with fitBounds; it has the canvas's own height-to-width ratio, so width is the
// limiting side. Set once after mount (its watch is not immediate) and only re-set when the column
// width changes, so a 30 s re-read never moves the map under your finger.
const canvas = ref<HTMLElement | null>(null)
const focus = ref<{ x: number, y: number, width: number, height: number } | null>(null)
function frame() {
  const el = canvas.value
  const width = Math.max(0, ...layout.value.nodes.filter(n => !n.parentNode).map(n => n.position.x + (n.width ?? 0)))
  if (!el || !width || !el.clientWidth || focus.value?.width === width) return
  focus.value = { x: 0, y: 0, width, height: width * el.clientHeight / el.clientWidth }
}
watch([canvas, layout], frame, { flush: 'post' })
onMounted(frame)
</script>

<template>
  <div class="space-y-3 py-4">
    <DashboardLoadState :error="error" :pending="pending && !nodes" :empty="pending || error || layout.nodes.length ? null : 'Nothing on the map right now.'" />
    <template v-if="nodes">
      <p class="text-xs text-muted">{{ counts }}</p>
      <div ref="canvas" class="h-[calc(100dvh-11rem)] min-h-80 overflow-hidden rounded-md border border-default">
        <CroutonFlow
          :rows="layout.nodes"
          :additional-edges="edges"
          collection="statusMap"
          data-mode="ephemeral"
          :node-type-components="nodeTypeComponents"
          :draggable="false"
          :controls="false"
          :minimap="false"
          :fit-view-on-mount="false"
          :focus-bounds="focus"
        />
      </div>
    </template>
  </div>
</template>
