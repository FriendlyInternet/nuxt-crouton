<script setup lang="ts">
// The inbox: every card that waits on the owner, newest first. The server renders the stored
// cards (no GitHub call), then the browser syncs from GitHub (POST /api/cards/sync) in the
// background and lists again. While the tab is visible it re-reads the stored cards every 30 s and
// when it becomes visible again (#4309: the clock syncs after a GitHub webhook), never syncing itself.
// Load/list rules: utils/inbox-core.ts; drawing and answering a card: components/cards/Card.vue + utils/card-answers.ts.
import CardsCard from '~/components/cards/Card.vue'
import { cardSendFor } from '~/utils/card-answers'
import type { ReadAtRecord } from '~~/shared/read-at'
import { REREAD_MS, errorText, nothingWaits, refreshInbox, relistInbox, rereadDue, waitingCards, type InboxCard, type InboxLoadState } from '~/utils/inbox-core'

definePageMeta({ middleware: 'auth' })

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

// The GitHub limit banner (#4909): CI jobs waiting for GitHub's rate limit. Extra, never a page error —
// a failed read keeps the last value. Read on load and on the 30 s re-read below (no second timer).
interface GhWaitJob { workflow: string, job: string, counter: string | null, until: string, runUrl: string }
const waits = ref<{ until: string | null, jobs: GhWaitJob[] }>({ until: null, jobs: [] })
const showWaitJobs = ref(false)
async function loadWaits() {
  try {
    const res = await $fetch<{ data: { until: string | null, jobs: GhWaitJob[] } | null }>('/api/status/gh-wait')
    if (res?.data) waits.value = res.data
  } catch {
    // keep the old value
  }
}
// When the card sync last read GitHub (#5736, components/ReadAt.vue). undefined until the first answer;
// a failed read keeps the last value. Read on load and on the 30 s re-read, as `loadWaits`.
const readAt = ref<ReadAtRecord | null | undefined>(undefined)
async function loadReadAt() {
  try {
    const res = await $fetch<{ data: ReadAtRecord | null }>('/api/cards/read-at')
    readAt.value = res?.data ?? null
  } catch {
    // keep the old value
  }
}
const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
const waitTitle = computed(() => {
  const n = waits.value.jobs.length
  return `Waiting for GitHub until ${hhmm(waits.value.until)}${n > 1 ? ` · ${n} jobs` : ''}`
})

onMounted(() => {
  refresh()
  loadWaits()
  loadReadAt()
})

// Pick up cards the clock synced after a GitHub change, without a reload (stored list only).
const visibility = useDocumentVisibility()
function reread() {
  if (!rereadDue({ visible: visibility.value === 'visible', busy: refreshing.value || loading.value })) return
  loadWaits()
  loadReadAt()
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
      <UButton to="/apps" variant="outline" icon="i-lucide-layout-grid" label="All apps" />
      <UButton to="/connections" variant="outline" icon="i-lucide-plug" label="Connections" />
    </div>

    <div class="space-y-4">
      <ReadAt :read-at="readAt" />
      <UAlert
        v-if="waits.jobs.length > 0"
        color="warning"
        variant="subtle"
        icon="i-lucide-hourglass"
        :title="waitTitle"
        :actions="[{ label: showWaitJobs ? 'Hide jobs' : 'Show jobs', color: 'warning', variant: 'ghost', onClick: () => { showWaitJobs = !showWaitJobs } }]"
      >
        <template v-if="showWaitJobs" #description>
          <ul class="mt-1 space-y-1">
            <li v-for="j in waits.jobs" :key="`${j.runUrl}:${j.job}:${j.until}`">
              <ULink :to="j.runUrl" target="_blank" class="underline">{{ j.workflow }} · {{ j.job }} · {{ hhmm(j.until) }}</ULink>
            </li>
          </ul>
        </template>
      </UAlert>
      <UAlert v-if="syncError" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="syncError" />
      <UAlert v-if="loadError" color="error" variant="subtle" icon="i-lucide-triangle-alert" :title="loadError" />

      <p v-if="loading" class="text-muted">Loading…</p>
      <p v-else-if="showNothing" class="text-muted">Nothing waits on you.</p>
      <p v-else-if="refreshing && !cards.length && !loadError" class="text-muted">Checking GitHub…</p>

      <CardsCard v-for="c in cards" :key="c.id" :card="c" :send="sendFor(c)" />
    </div>
  </UContainer>
</template>
