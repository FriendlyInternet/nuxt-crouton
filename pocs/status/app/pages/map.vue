<script setup lang="ts">
// The map on its own page (#5947, moved out of the All apps tabs). Sections per initiative, "Show parked",
// "Top", and a tap that opens a card in place — the canvas itself is components/dashboard/MapTab.vue.
import { REREAD_MS, errorText, relistInbox, rereadDue, waitingCards, type InboxCard, type InboxLoadState } from '~/utils/inbox-core'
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

// --- The opened card (#5895) --- the page's own list of waiting inbox cards (same URL as the inbox
// page, stored cards only, never syncs), re-read on the 30 s tick; a failed re-read keeps the list.
const { getTeamId } = useTeamContext()
const inboxUrl = `/api/teams/${getTeamId() ?? 'test1'}/inbox-cards`
const { data: inboxRes, error: inboxFetchError, status: inboxStatus } = await useFetch<InboxCard[]>(inboxUrl, { lazy: true })
const inboxCards = ref<InboxCard[]>([])
const inboxLoadError = ref<string | null>(null)
const inboxBusy = ref(false)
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
}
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
  <UContainer class="py-4 sm:py-6">
    <DashboardMapTab
      v-model:show-parked="showParked"
      :error="mapRes?.error"
      :pending="mapStatus === 'pending'"
      :nodes="mapNodes"
      :inbox="inboxCards"
      :inbox-pending="inboxStatus === 'pending' && !inboxCards.length"
      :inbox-error="inboxLoadError"
      :send-for="sendFor"
    />
  </UContainer>
</template>
