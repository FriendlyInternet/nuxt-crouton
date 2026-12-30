<script setup lang="ts">
// Map tab (#5749): the open work on one canvas you drag and pinch. Epics are boxes (MapGroupNode),
// tickets are cards (MapTicketNode), a line with an arrow runs from a ticket to the one waiting on it.
// The page fetches GET /api/status/map and re-reads it every 30 s while visible; the pure mapLayout
// (utils/map-layout.ts) works out what shows and where. Read-only: nothing drags, nothing connects.
// A tap on a card or an epic box opens it in place (#5895, MapOpenCard.vue): its waiting questions from the
// page's inbox list. Rule: a tap on the map opens; it never leaves the app.
// Above the map, the "Waits on you" strip (#6002, MapWaitsStrip.vue, pills from utils/map-strip.ts): a tap on a
// pill moves the map to that node; a question with no place on the map opens by itself in the same panel.
import type { Component } from 'vue'
import type { Edge } from '@vue-flow/core'
import { boxOf, GAP, mapLayout, mapWaits } from '~/utils/map-layout'
import { closesAfterAnswer, openCards, openNode } from '~/utils/map-open'
import { mapStrip, pickPill } from '~/utils/map-strip'
import type { MapViewNode } from '~/utils/dashboard'
import type { InboxCard } from '~/utils/inbox-core'
import type { StripLoadState } from '~/utils/map-strip'
import type { cardSendFor } from '~/utils/card-answers'

const props = withDefaults(defineProps<{
  error?: string | null
  pending: boolean
  nodes: MapViewNode[] | null
  /** The page's own list of waiting inbox cards (#5895). */
  inbox?: InboxCard[]
  inboxPending?: boolean
  inboxError?: string | null
  /** The page's inbox load state, for the strip's line when nothing waits (#6028); the opened card keeps the two above. */
  inboxState: StripLoadState
  sendFor?: (card: InboxCard) => ReturnType<typeof cardSendFor>
}>(), { inbox: () => [], inboxPending: false, inboxError: null, sendFor: () => undefined })
// "Show parked" (#5777): the map page (pages/index.vue, the first screen since #6028) holds it, off at first, never stored.
const showParked = defineModel<boolean>('showParked', { default: false })

const nodeTypeComponents = {
  mapGroup: { component: resolveComponent('DashboardMapGroupNode') as Component, isContainer: true },
  mapTicket: { component: resolveComponent('DashboardMapTicketNode') as Component },
  mapHeading: { component: resolveComponent('DashboardMapHeadingNode') as Component }
}

const layout = computed(() => mapLayout(props.nodes ?? [], { showParked: showParked.value }))
// One heading per initiative section (#5918), then the boxes and cards.
const rows = computed(() => [...layout.value.headings, ...layout.value.nodes])
// mapLayout's edges are Vue Flow edges typed locally (its 'arrowclosed' is MarkerType.ArrowClosed).
const edges = computed(() => layout.value.edges as unknown as Edge[])
const counts = computed(() => {
  const c = layout.value.counts
  const parked = `${c.parkedEpics} parked ${c.parkedEpics === 1 ? 'epic' : 'epics'} and ${c.parkedTickets} parked ${c.parkedTickets === 1 ? 'ticket' : 'tickets'}`
  const where = showParked.value ? 'are shown dimmed at the bottom, under their initiative' : 'are not shown'
  return `${parked} ${where}. ${c.other} other ${c.other === 1 ? 'issue is' : 'issues are'} not shown.`
})

// Start view: the top of the map (#5918) fills the canvas width with the first heading at the top, so the
// section that needs you shows first at reading size. Every heading is the map's full width, so framing
// headings[0] frames the whole width. CroutonFlow frames this rectangle with fitBounds; it has the canvas's
// own height-to-width ratio, so width is the limiting side; the map's width is the same with the switch
// on or off, so the parked part never changes it (#5777).
// The camera moves only three times: on first load (focus is set once; the watch covers data that arrives
// after mount), on "Top", and on "Show on map" in the opened card (#5994) or a tap on a node's pill in the
// "Waits on you" strip (#6002, the same showOn). Those always assign a fresh object so CroutonFlow's deep watch fires even when the numbers are unchanged. The switch and
// the 30 s re-read never move the map.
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
function top() {
  const v = startView()
  if (v) focus.value = { ...v }
}
/** "Show on map": the start view's width, with that ticket (or box) GAP below the top of the canvas. */
function showOn(num: number) {
  const box = boxOf(layout.value.nodes, String(num))
  const v = startView()
  if (!box || !v) return
  focus.value = { x: v.x, y: Math.max(0, box.y - GAP), width: v.width, height: v.height }
}
watch([canvas, layout], frame, { flush: 'post' })
onMounted(frame)

// --- The opened card (#5895) --- one at a time, held by id and read from the current layout on every
// render, so the 30 s re-read keeps it open (question cards are keyed by card.id: a typed note stays).
const openId = ref<string | null>(null)
const openFrom = ref<DOMRect | null>(null)
const open = computed(() => openNode(openId.value, layout.value.nodes))
// The opened node's blockers that are on the map, with their titles (#5994).
const openWaits = computed(() => open.value
  ? mapWaits(open.value.data, new Map(layout.value.nodes.map(n => [n.data.number, n.data])))
  : [])
watch(open, (n) => {
  if (!n) openId.value = null
})
// nodeClick carries no node type: an id not among the boxes and cards is a heading, which opens nothing.
function onNodeClick(id: string, _data: unknown, event: MouseEvent | TouchEvent) {
  if (!layout.value.nodes.some(n => n.id === id)) return
  openFrom.value = (event.target as Element | null)?.closest('.vue-flow__node')?.getBoundingClientRect() ?? null
  looseId.value = null
  openId.value = id
}

// --- The "Waits on you" strip (#6002) --- one pill per node with open questions, one per question with no
// place on the map. A node's pill only moves the map (it never opens the card); a loose pill opens its
// question in the same panel, held by card id and read from the inbox on every render. One panel at a time.
const pills = computed(() => mapStrip(layout.value.nodes, props.inbox))
const looseId = ref<string | null>(null)
const loose = computed(() => looseId.value === null ? null : props.inbox.find(c => c.id === looseId.value) ?? null)
function onPick(key: string) {
  const { looseId: id, show } = pickPill(pills.value, key)
  if (show !== null) showOn(show)
  if (id !== null) {
    openId.value = null
    looseId.value = id
  }
}

// A panel closes when its last question was answered (the page's list got it removed).
watch(() => props.inbox, (after, before) => {
  if (open.value && closesAfterAnswer(open.value.data, before ?? [], after ?? [])) openId.value = null
  if (looseId.value !== null && !(after ?? []).some(c => c.id === looseId.value)) looseId.value = null
})
</script>

<template>
  <div class="space-y-3 py-4">
    <DashboardLoadState :error="error" :pending="pending && !nodes" :empty="pending || error || layout.nodes.length ? null : 'Nothing on the map right now.'" />
    <template v-if="nodes">
      <DashboardMapWaitsStrip :pills="pills" :state="inboxState" @pick="onPick" />
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-xs text-muted">{{ counts }}</p>
        <USwitch v-model="showParked" label="Show parked" size="sm" />
      </div>
      <div ref="canvas" class="relative h-[calc(100dvh-19rem)] min-h-80 overflow-hidden rounded-md [contain:layout]">
        <CroutonFlow
          :rows="rows"
          :additional-edges="edges"
          collection="statusMap"
          data-mode="ephemeral"
          :node-type-components="nodeTypeComponents"
          :draggable="false"
          :controls="false"
          :minimap="false"
          :background="false"
          :fit-view-on-mount="false"
          :focus-bounds="focus"
          @node-click="onNodeClick"
        />
        <UButton icon="i-lucide-locate-fixed" label="Top" color="neutral" variant="solid" size="sm" class="absolute bottom-3 left-3 z-10" @click="top" />
        <!-- runtime-cost-ok: the key is the tapped card's id; a different card must rebuild the open panel from scratch (one panel at a time) -->
        <DashboardMapOpenCard
          v-if="open"
          :key="open.id"
          :node="open.data"
          :group="open.type === 'mapGroup'"
          :from="openFrom"
          :cards="openCards(open.data, inbox)"
          :pending="inboxPending"
          :error="inboxError"
          :send-for="sendFor"
          :waits="openWaits"
          @close="openId = null"
          @show="showOn"
        />
        <!-- runtime-cost-ok: the key is the loose question's card id; another question rebuilds the panel (one panel at a time) -->
        <DashboardMapOpenCard
          v-else-if="loose"
          :key="`loose-${loose.id}`"
          :loose="{ number: loose.sourceNumber, title: loose.title }"
          :group="false"
          :from="null"
          :cards="[loose]"
          :pending="inboxPending"
          :error="inboxError"
          :send-for="sendFor"
          @close="looseId = null"
        />
      </div>
    </template>
  </div>
</template>
