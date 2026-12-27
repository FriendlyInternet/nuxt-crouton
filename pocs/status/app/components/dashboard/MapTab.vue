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
// "Show parked" (#5777): the page holds it (UTabs unmounts a hidden tab), off at first, never stored.
const showParked = defineModel<boolean>('showParked', { default: false })

const nodeTypeComponents = {
  mapGroup: { component: resolveComponent('DashboardMapGroupNode') as Component, isContainer: true },
  mapTicket: { component: resolveComponent('DashboardMapTicketNode') as Component },
  mapHeading: { component: resolveComponent('DashboardMapHeadingNode') as Component }
}

const layout = computed(() => mapLayout(props.nodes ?? [], { showParked: showParked.value }))
// One heading per initiative column (#5872), then the boxes and cards.
const rows = computed(() => [...layout.value.headings, ...layout.value.nodes])
// mapLayout's edges are Vue Flow edges typed locally (its 'arrowclosed' is MarkerType.ArrowClosed).
const edges = computed(() => layout.value.edges as unknown as Edge[])
const counts = computed(() => {
  const c = layout.value.counts
  const parked = `${c.parkedEpics} parked ${c.parkedEpics === 1 ? 'epic' : 'epics'} and ${c.parkedTickets} parked ${c.parkedTickets === 1 ? 'ticket' : 'tickets'}`
  const where = showParked.value ? 'are shown dimmed under their initiative' : 'are not shown'
  return `${parked} ${where}. ${c.other} other ${c.other === 1 ? 'issue is' : 'issues are'} not shown.`
})

// Start view: the first initiative column (#5872) fills the canvas width with its heading at the top,
// so the column that needs you shows first at reading size (fitting the whole map would shrink the
// columns to unreadable). CroutonFlow frames this rectangle with fitBounds; it has the canvas's own
// height-to-width ratio, so width is the limiting side; a column's width is the same with the switch
// on or off, so the parked part never changes it (#5777).
// The camera moves only twice: on first load (focus is set once; the watch covers data that arrives
// after mount) and on "First column", which always assigns a fresh object so CroutonFlow's deep watch
// fires even when the numbers are unchanged. The switch and the 30 s re-read never move the map.
const canvas = ref<HTMLElement | null>(null)
const focus = ref<{ x: number, y: number, width: number, height: number } | null>(null)
function startView() {
  const el = canvas.value
  const h = layout.value.headings[0]
  if (!el || !h || !h.width || !el.clientWidth) return null
  return { x: h.position.x, y: 0, width: h.width, height: h.width * el.clientHeight / el.clientWidth }
}
function frame() {
  if (focus.value) return
  focus.value = startView()
}
function firstColumn() {
  const v = startView()
  if (v) focus.value = { ...v }
}
watch([canvas, layout], frame, { flush: 'post' })
onMounted(frame)
</script>

<template>
  <div class="space-y-3 py-4">
    <DashboardLoadState :error="error" :pending="pending && !nodes" :empty="pending || error || layout.nodes.length ? null : 'Nothing on the map right now.'" />
    <template v-if="nodes">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-muted">{{ counts }}</p>
        <USwitch v-model="showParked" label="Show parked" size="sm" />
      </div>
      <div ref="canvas" class="relative h-[calc(100dvh-11rem)] min-h-80 overflow-hidden rounded-md border border-default">
        <CroutonFlow
          :rows="rows"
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
        <UButton icon="i-lucide-locate-fixed" label="First column" color="neutral" variant="solid" size="sm" class="absolute bottom-3 left-3 z-10" @click="firstColumn" />
      </div>
    </template>
  </div>
</template>
