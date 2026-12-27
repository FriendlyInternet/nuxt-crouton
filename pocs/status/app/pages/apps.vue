<script setup lang="ts">
// The dashboard: Apps · Decisions · Changelog · Clock · Pipeline · Map. The page fetches and owns the filter
// state (so it survives switching tabs); each tab is its own component in components/dashboard/.
import { sortClockRows } from '~/utils/dashboard'
import { REREAD_MS, errorText, relistInbox, rereadDue, waitingCards, type InboxCard, type InboxLoadState } from '~/utils/inbox-core'
import { cardSendFor } from '~/utils/card-answers'
import { loadFinishedAt, olderReadAt, tabRereadDue } from '~/utils/read-at'
import type { ReadAtRecord } from '~~/shared/read-at'
import type { AppRow, BoardRow, ChangelogRow, ClockRow, Decision, MapViewNode, ToTestItem } from '~/utils/dashboard'

definePageMeta({ middleware: 'auth' })

const TABS = [
  { label: 'Apps', slot: 'apps', icon: 'i-lucide-layout-grid' },
  { label: 'Decisions', slot: 'decisions', icon: 'i-lucide-scale' },
  { label: 'Changelog', slot: 'changelog', icon: 'i-lucide-list' },
  { label: 'Clock', slot: 'clock', icon: 'i-lucide-clock' },
  { label: 'Pipeline', slot: 'pipeline', icon: 'i-lucide-square-kanban' },
  { label: 'Map', slot: 'map', icon: 'i-lucide-map' }
]
// On a phone (below sm) the tabs show their icon only, plus the label on the selected tab.
const activeTab = ref('apps')
const tabs = computed(() => TABS.map(t => ({
  ...t,
  value: t.slot,
  ui: { label: t.slot === activeTab.value ? '' : 'hidden sm:inline' }
})))

// Each GitHub-backed endpoint also answers `readAt`: when GitHub was read (#5781), shown at the top of its tab.
const { data: totest, status: totestStatus, refresh: refreshTotest } = await useFetch<{ data: ToTestItem[] | null, error: string | null, readAt?: ReadAtRecord | null }>('/api/status/totest', { lazy: true })
const { data: decisionsRes, status: decisionsStatus, refresh: refreshDecisions } = await useFetch<{ data: { decisions: Decision[] } | null, error: string | null, readAt?: ReadAtRecord | null }>('/api/status/decisions', { lazy: true })
const { data: changelogRes, status: changelogStatus, refresh: refreshChangelog } = await useFetch<{ data: ChangelogRow[] | null, error: string | null, readAt?: ReadAtRecord | null }>('/api/status/changelog', { lazy: true })
const { data: clockRes, status: clockStatus, refresh: refreshClock } = await useFetch<{ data: ClockRow[] | null, error: string | null, readAt?: ReadAtRecord | null }>('/api/status/clock', { lazy: true })

// --- Clock ---
const clockRows = computed(() => sortClockRows(clockRes.value?.data ?? []))

// --- Pipeline (#4349) --- re-read every 30 s while the page is visible, as the inbox does (D1 + KV, no GitHub).
const { data: boardRes, status: boardStatus, refresh: refreshBoard } = await useFetch<{ data: BoardRow[] | null, error: string | null, readAt: ReadAtRecord | null }>('/api/status/board', { lazy: true })
const boardRows = computed(() => boardRes.value?.data ?? [])
// --- Map (#5749) --- same 30 s re-read as the board (KV + D1 only, no GitHub).
const { data: mapRes, status: mapStatus, refresh: refreshMap } = await useFetch<{ data: { nodes: MapViewNode[], updatedAt: string | null } | null, error: string | null }>('/api/status/map', { lazy: true })
// A failed re-read answers `data: null`: keep the last good nodes so the canvas and an opened card stay (#5895).
const lastMap = ref<MapViewNode[] | null>(null)
watch(mapRes, (r) => {
  if (r?.data?.nodes) lastMap.value = r.data.nodes
}, { immediate: true })
const mapNodes = computed(() => mapRes.value?.data?.nodes ?? lastMap.value)

// --- The Map's opened card (#5895) --- the page's own list of waiting inbox cards (same URL as the inbox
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
  if (rereadDue({ visible, busy: boardStatus.value === 'pending' })) refreshBoard()
  if (rereadDue({ visible, busy: mapStatus.value === 'pending' })) refreshMap()
  if (rereadDue({ visible, busy: inboxBusy.value || inboxStatus.value === 'pending' })) {
    relistInbox({ list: () => $fetch<InboxCard[]>(inboxUrl), sync: () => Promise.resolve(null), update: applyInbox })
  }
}
useIntervalFn(reread, REREAD_MS)
watch(visibility, (v) => {
  if (v === 'visible') {
    reread()
    rereadTab(activeTab.value)
  }
})

// --- Apps --- (`error` is GitHub's; `inboxError` is the inbox database's, #5781)
const { data: appsRes, status: appsStatus, refresh: refreshApps } = await useFetch<{ data: AppRow[] | null, error: string | null, inboxError?: string | null, readAt?: ReadAtRecord | null }>('/api/status/apps', { lazy: true })
const items = computed(() => totest.value?.data ?? [])
// The Apps tab shows apps and what waits to be tested: one line for both reads, the older one.
const appsReadAt = computed(() => olderReadAt(appsRes.value?.readAt, totest.value?.readAt))

// --- Re-read on return (#5782) --- a tab you select (or come back to) more than 5 min after the page got its
// data reads GitHub again. `loadedAt` = client time each endpoint's last load finished; never reset to null.
const ENDPOINTS = {
  apps: { status: appsStatus, refresh: refreshApps },
  totest: { status: totestStatus, refresh: refreshTotest },
  decisions: { status: decisionsStatus, refresh: refreshDecisions },
  changelog: { status: changelogStatus, refresh: refreshChangelog },
  clock: { status: clockStatus, refresh: refreshClock }
}
type Endpoint = keyof typeof ENDPOINTS
const TAB_ENDPOINTS: Record<string, Endpoint[]> = { 'apps': ['apps', 'totest'], 'decisions': ['decisions'], 'changelog': ['changelog'], 'clock': ['clock'] }
const loadedAt = reactive<Record<Endpoint, number | null>>({ apps: null, totest: null, decisions: null, changelog: null, clock: null })
function noteLoaded(key: Endpoint) {
  const t = loadFinishedAt(ENDPOINTS[key].status.value, Date.now())
  if (t !== null) loadedAt[key] = t
}
const endpointKeys = Object.keys(ENDPOINTS) as Endpoint[]
// Data that came with the server-rendered page: the browser never sees that load finish.
onMounted(() => endpointKeys.forEach(noteLoaded))
for (const key of endpointKeys) watch(ENDPOINTS[key].status, () => noteLoaded(key))
function rereadTab(tab: string) {
  const keys = TAB_ENDPOINTS[tab]
  if (!keys) return
  const due = tabRereadDue({
    loadedAt: keys.map(k => loadedAt[k]).filter((t): t is number => t !== null),
    now: Date.now(),
    visible: visibility.value === 'visible',
    busy: keys.some(k => ENDPOINTS[k].status.value === 'pending')
  })
  if (due) keys.forEach(k => ENDPOINTS[k].refresh())
}
watch(activeTab, rereadTab)
const appCards = computed(() => {
  const todo = (app: string) => items.value.filter(i => i.app === app)
  return (appsRes.value?.data ?? [])
    .map(a => ({ ...a, toTest: todo(a.app) }))
    .sort((a, b) => b.toTest.length - a.toTest.length || a.app.localeCompare(b.app))
})

// --- Decisions ---
const decisions = computed(() => decisionsRes.value?.data?.decisions ?? [])
const expanded = ref<string | null>(null)

// --- Changelog ---
const search = ref('')
const areaFilter = ref<string | null>(null)
const showChores = ref(false)
// Map tab's "Show parked" (#5777): kept here because UTabs unmounts a hidden tab; for the visit only.
const showParked = ref(false)
const rows = computed(() => changelogRes.value?.data ?? [])
// Chores are hidden unless "Show chores" is on; the area chips count only what is shown.
const shownRows = computed(() => rows.value.filter(r => showChores.value || r.kind !== 'chore'))
const areas = computed(() => [...new Set(shownRows.value.map(r => r.area))].sort())
const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  return shownRows.value.filter(r =>
    (!areaFilter.value || r.area === areaFilter.value)
    && (!q || r.title.toLowerCase().includes(q) || r.area.toLowerCase().includes(q))
  )
})
</script>

<template>
  <UContainer class="py-4 sm:py-6">
    <UButton to="/" variant="ghost" color="neutral" icon="i-lucide-arrow-left" label="Inbox" class="mb-2" />
    <UTabs v-model="activeTab" :items="tabs" class="w-full">
      <template #apps>
        <DashboardAppsTab :error="appsRes?.inboxError" :pending="appsStatus === 'pending'" :cards="appCards" :read-at="appsReadAt" />
      </template>
      <template #decisions>
        <DashboardDecisionsTab v-model:expanded="expanded" :pending="decisionsStatus === 'pending'" :decisions="decisions" :read-at="decisionsRes?.readAt" />
      </template>
      <template #changelog>
        <DashboardChangelogTab v-model:search="search" v-model:area="areaFilter" v-model:show-chores="showChores" :pending="changelogStatus === 'pending'" :areas="areas" :rows="filteredRows" :read-at="changelogRes?.readAt" />
      </template>
      <template #clock>
        <DashboardClockTab :pending="clockStatus === 'pending'" :rows="clockRows" :read-at="clockRes?.readAt" />
      </template>
      <template #pipeline>
        <DashboardPipelineTab :error="boardRes?.error" :pending="boardStatus === 'pending'" :rows="boardRows" :read-at="boardRes?.readAt" />
      </template>
      <template #map>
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
      </template>
    </UTabs>
  </UContainer>
</template>
