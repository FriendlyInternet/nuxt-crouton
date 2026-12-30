<script setup lang="ts">
// The inbox (`/inbox`, under More since #6028; the map at `/` is the first screen): every card that waits on the
// owner, newest first. The server renders the stored cards (no GitHub call), then the browser syncs from GitHub (POST /api/cards/sync) in the
// background and lists again. While the tab is visible it re-reads the stored cards every 30 s and
// when it becomes visible again (#4309: the clock syncs after a GitHub webhook), never syncing itself.
// Load/list rules: utils/inbox-core.ts; drawing and answering a card: components/cards/Card.vue + utils/card-answers.ts.
import CardsCard from '~/components/cards/Card.vue'
import { cardSendFor } from '~/utils/card-answers'
import { REREAD_MS, errorText, nothingWaits, refreshInbox, relistInbox, rereadDue, waitingCards, type InboxCard, type InboxLoadState } from '~/utils/inbox-core'

definePageMeta({ middleware: 'auth', layout: 'with-bar' })

const { getTeamId } = useTeamContext()
// One-team mode: the slug `test1` resolves too if the team is not known yet.
const listUrl = `/api/teams/${getTeamId() ?? 'test1'}/inbox-cards`

// Stored cards only, fetched during the server render so the first HTML already shows them.
const { data: stored, error: storedError } = await useFetch<InboxCard[]>(listUrl)

const cards = ref<InboxCard[]>(waitingCards(Array.isArray(stored.value) ? stored.value : []))
const loading = ref(false)
// The GitHub refresh runs once the page is open; until it ends, an empty list is not "nothing".
const refreshing = ref(true)
const syncError = ref<string | null>(null)
const loadError = ref<string | null>(storedError.value ? errorText(storedError.value, 'Could not load cards.') : null)

const showNothing = computed(() => nothingWaits({
  cards: cards.value,
  loading: loading.value,
  refreshing: refreshing.value,
  loadError: loadError.value,
  syncError: syncError.value
}))

function applyLoad(patch: Partial<InboxLoadState>) {
  if (patch.cards !== undefined) cards.value = patch.cards
  if (patch.loading !== undefined) loading.value = patch.loading
  if (patch.refreshing !== undefined) refreshing.value = patch.refreshing
  if (patch.loadError !== undefined) loadError.value = patch.loadError
  if (patch.syncError !== undefined) syncError.value = patch.syncError
}

function refresh() {
  return refreshInbox({
    list: () => $fetch<InboxCard[]>(listUrl),
    sync: () => $fetch<unknown>('/api/cards/sync', { method: 'POST' }),
    update: applyLoad
  })
}

// Each card's answer path (#5880, utils/card-answers.ts): this page owns the list, $fetch posts.
// On success the card leaves the list (and unmounts); on failure it stays.
const sendFor = (c: InboxCard) => cardSendFor(
  c,
  { get: () => cards.value, set: (next) => { cards.value = next } },
  (cardId, body) => $fetch(`/api/cards/${cardId}/answer`, { method: 'POST', body })
)

// The GitHub notes (#6028, components/GithubNotes.vue): the read-time line and the GitHub-limit banner. They
// read on mount and again whenever `tick` changes: on the 30 s re-read and once this page's own GitHub read settled.
const tick = ref(0)

onMounted(() => {
  refresh().finally(() => { tick.value++ })
})

// Pick up cards the clock synced after a GitHub change, without a reload (stored list only).
const visibility = useDocumentVisibility()
function reread() {
  if (!rereadDue({ visible: visibility.value === 'visible', busy: refreshing.value || loading.value })) return
  tick.value++
  relistInbox({
    list: () => $fetch<InboxCard[]>(listUrl),
    sync: () => Promise.resolve(null),
    update: applyLoad
  })
}
useIntervalFn(reread, REREAD_MS)
watch(visibility, (v) => {
  if (v === 'visible') reread()
})
</script>

<template>
  <UContainer class="@container py-4 sm:py-6">
    <div class="mb-4 flex flex-wrap items-center gap-2">
      <h1 class="flex-1 text-xl font-semibold">Waiting for you</h1>
    </div>

    <div class="space-y-4">
      <GithubNotes :tick="tick" />
      <UAlert v-if="syncError" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="syncError" />
      <UAlert v-if="loadError" color="error" variant="subtle" icon="i-lucide-triangle-alert" :title="loadError" />

      <p v-if="loading" class="text-muted">Loading…</p>
      <p v-else-if="showNothing" class="text-muted">Nothing waits on you.</p>
      <p v-else-if="refreshing && !cards.length && !loadError" class="text-muted">Checking GitHub…</p>

      <CardsCard v-for="c in cards" :key="c.id" :card="c" :send="sendFor(c)" />
    </div>
  </UContainer>
</template>
