<script setup lang="ts">
// The map, the app's first screen at `/` (#6028; on its own page since #5947, `/map` redirects here). Sections per
// initiative, "Show parked", "Top", and a tap that opens a card in place — the canvas itself is
// components/dashboard/MapTab.vue. Rule: the first screen is the one that reads GitHub when the app opens
// (`openFirstScreen`, utils/inbox-core.ts); above the map, the GitHub notes (components/GithubNotes.vue).
import { REREAD_MS, errorText, openFirstScreen, relistInbox, rereadDue, waitingCards, type InboxCard, type InboxLoadState } from '~/utils/inbox-core'
import { cardSendFor } from '~/utils/card-answers'
import type { MapViewNode } from '~/utils/dashboard'

definePageMeta({ middleware: 'auth', layout: 'with-bar' })

// --- Map (#5749) --- re-read every 30 s while the page is visible (KV + D1 only, no GitHub).
const { data: mapRes, status: mapStatus, refresh: refreshMap } = await useFetch<{ data: { nodes: MapViewNode[], updatedAt: string | null } | null, error: string | null }>('/api/status/map', { lazy: true })
// A failed re-read answers `data: null`: keep the last good nodes so the canvas and an opened card stay (#5895).
const lastMap = ref<MapViewNode[] | null>(null)
watch(mapRes, (r) => {
  if (r?.data?.nodes) lastMap.value = r.data.nodes
}, { immediate: true })
const mapNodes = computed(() => mapRes.value?.data?.nodes ?? lastMap.value)

// --- The page's inbox list (#5895, #6028) --- the waiting inbox cards behind the strip and the opened card (same URL
// as the inbox page). Stored cards first (lazy read), then one GitHub read on mount; the 30 s re-read is stored-only.
// A failed re-read keeps the list.
const { getTeamId } = useTeamContext()
const inboxUrl = `/api/teams/${getTeamId() ?? 'test1'}/inbox-cards`
const { data: inboxRes, error: inboxFetchError, status: inboxStatus } = await useFetch<InboxCard[]>(inboxUrl, { lazy: true })
const inboxCards = ref<InboxCard[]>([])
const inboxLoadError = ref<string | null>(null)
const inboxBusy = ref(false)
// The GitHub read runs once the page is open; until it ends, an empty list is not "nothing".
const refreshing = ref(true)
const syncError = ref<string | null>(null)
watch(inboxRes, (d) => {
  inboxCards.value = waitingCards(Array.isArray(d) ? d : [])
}, { immediate: true })
watch(inboxFetchError, (e) => {
  inboxLoadError.value = e ? errorText(e, 'Could not load cards.') : null
}, { immediate: true })
function applyInbox(patch: Partial<InboxLoadState>) {
  if (patch.cards !== undefined) inboxCards.value = patch.cards
  if (patch.loading !== undefined) inboxBusy.value = patch.loading
  if (patch.loadError !== undefined) inboxLoadError.value = patch.loadError
  if (patch.refreshing !== undefined) refreshing.value = patch.refreshing
  if (patch.syncError !== undefined) syncError.value = patch.syncError
}
// The first read only (the 30 s re-read's `loading` feeds `busy` alone, so the row keeps its line during it).
const firstLoad = computed(() => inboxStatus.value === 'pending' && !inboxCards.value.length)
const inboxState = computed(() => ({
  cards: inboxCards.value,
  loading: firstLoad.value,
  refreshing: refreshing.value,
  loadError: inboxLoadError.value,
  syncError: syncError.value
}))

// The GitHub notes re-read whenever this changes: after the first screen's GitHub read and on every visible re-read.
const tick = ref(0)

onMounted(() => openFirstScreen({
  list: () => $fetch<InboxCard[]>(inboxUrl),
  sync: () => $fetch<unknown>('/api/cards/sync', { method: 'POST' }),
  update: applyInbox,
  // The map and the read-time line built from this read, not the one before it.
  after: () => {
    refreshMap()
    tick.value++
  }
}))
// Each card's answer path, as on the inbox page (utils/card-answers.ts). `set` also runs after a failed
// answer, so the map is re-read only when the list got shorter (a card left it).
const sendFor = (card: InboxCard) => cardSendFor(
  card,
  {
    get: () => inboxCards.value,
    set: (next) => {
      const shorter = next.length < inboxCards.value.length
      inboxCards.value = next
      if (shorter) refreshMap()
    }
  },
  (id, body) => $fetch(`/api/cards/${id}/answer`, { method: 'POST', body })
)

const visibility = useDocumentVisibility()
function reread() {
  const visible = visibility.value === 'visible'
  // The first screen's GitHub read re-reads both when it ends.
  if (!visible || refreshing.value) return
  tick.value++
  if (rereadDue({ visible, busy: mapStatus.value === 'pending' })) refreshMap()
  if (rereadDue({ visible, busy: inboxBusy.value || inboxStatus.value === 'pending' })) {
    relistInbox({ list: () => $fetch<InboxCard[]>(inboxUrl), sync: () => Promise.resolve(null), update: applyInbox })
  }
}
useIntervalFn(reread, REREAD_MS)
watch(visibility, (v) => {
  if (v === 'visible') reread()
})

// "Show parked" (#5777): off at first, for the visit only (never stored).
const showParked = ref(false)
</script>

<template>
  <UContainer class="flex h-[calc(100dvh-4.5rem-env(safe-area-inset-bottom))] min-h-fit flex-col pt-4 sm:pt-6">
    <div class="mb-3 space-y-3">
      <GithubNotes :tick="tick" />
      <UAlert v-if="syncError" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="syncError" />
    </div>
    <DashboardMapTab
      v-model:show-parked="showParked"
      :error="mapRes?.error"
      :pending="mapStatus === 'pending'"
      :nodes="mapNodes"
      :inbox="inboxCards"
      :inbox-pending="firstLoad"
      :inbox-error="inboxLoadError"
      :inbox-state="inboxState"
      :send-for="sendFor"
    />
  </UContainer>
</template>
