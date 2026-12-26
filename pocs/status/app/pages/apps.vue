<script setup lang="ts">
// The dashboard: Apps · To test · Decisions · Changelog · Clock · Pipeline · Map. The page fetches and owns the filter
// state (so it survives switching tabs); each tab is its own component in components/dashboard/.
import { sortClockRows } from '~/utils/dashboard'
import { REREAD_MS, rereadDue } from '~/utils/inbox-core'
import type { ReadAtRecord } from '~~/shared/read-at'
import type { AppRow, BoardRow, ChangelogRow, ClockRow, Decision, MapViewNode, OpenQuestion, ToTestGroup, ToTestItem } from '~/utils/dashboard'

definePageMeta({ middleware: 'auth' })

const TABS = [
  { label: 'Apps', slot: 'apps', icon: 'i-lucide-layout-grid' },
  { label: 'To test', slot: 'to-test', icon: 'i-lucide-flask-conical' },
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

const { data: totest, status: totestStatus } = await useFetch<{ data: ToTestItem[] | null, error: string | null }>('/api/status/totest', { lazy: true })
const { data: decisionsRes, status: decisionsStatus } = await useFetch<{ data: { decisions: Decision[], openQuestions: OpenQuestion[] } | null, error: string | null }>('/api/status/decisions', { lazy: true })
const { data: changelogRes, status: changelogStatus } = await useFetch<{ data: ChangelogRow[] | null, error: string | null }>('/api/status/changelog', { lazy: true })
const { data: clockRes, status: clockStatus } = await useFetch<{ data: ClockRow[] | null, error: string | null }>('/api/status/clock', { lazy: true })

// --- Clock ---
const clockRows = computed(() => sortClockRows(clockRes.value?.data ?? []))

// --- Pipeline (#4349) --- re-read every 30 s while the page is visible, as the inbox does (D1 + KV, no GitHub).
const { data: boardRes, status: boardStatus, refresh: refreshBoard } = await useFetch<{ data: BoardRow[] | null, error: string | null, readAt: ReadAtRecord | null }>('/api/status/board', { lazy: true })
const boardRows = computed(() => boardRes.value?.data ?? [])
// --- Map (#5749) --- same 30 s re-read as the board (KV + D1 only, no GitHub).
const { data: mapRes, status: mapStatus, refresh: refreshMap } = await useFetch<{ data: { nodes: MapViewNode[], updatedAt: string | null } | null, error: string | null }>('/api/status/map', { lazy: true })
const mapNodes = computed(() => mapRes.value?.data?.nodes ?? null)

const visibility = useDocumentVisibility()
function reread() {
  const visible = visibility.value === 'visible'
  if (rereadDue({ visible, busy: boardStatus.value === 'pending' })) refreshBoard()
  if (rereadDue({ visible, busy: mapStatus.value === 'pending' })) refreshMap()
}
useIntervalFn(reread, REREAD_MS)
watch(visibility, (v) => {
  if (v === 'visible') reread()
})

// --- Apps --- (`error` is GitHub's; `inboxError` is the inbox database's, #5781)
const { data: appsRes, status: appsStatus } = await useFetch<{ data: AppRow[] | null, error: string | null, inboxError?: string | null }>('/api/status/apps', { lazy: true })
const appCards = computed(() => {
  const todo = (app: string) => items.value.filter(i => i.app === app)
  return (appsRes.value?.data ?? [])
    .map(a => ({ ...a, toTest: todo(a.app) }))
    .sort((a, b) => b.toTest.length - a.toTest.length || a.app.localeCompare(b.app))
})

// --- To test ---
const appFilter = ref<string | null>(null)
const items = computed(() => totest.value?.data ?? [])
const apps = computed(() => [...new Set(items.value.map(i => i.app ?? 'general'))].sort())
const groups = computed<ToTestGroup[]>(() => {
  const by = new Map<string, ToTestItem[]>()
  for (const i of items.value) {
    const key = i.app ?? 'general'
    if (appFilter.value && appFilter.value !== key) continue
    by.set(key, [...(by.get(key) ?? []), i])
  }
  return [...by.entries()].map(([app, list]) => ({ app, list, stagingUrl: list.find(i => i.stagingUrl)?.stagingUrl ?? null }))
})

// --- Decisions ---
const decisions = computed(() => decisionsRes.value?.data?.decisions ?? [])
const openQuestions = computed(() => decisionsRes.value?.data?.openQuestions ?? [])
const expanded = ref<string | null>(null)

// --- Changelog ---
const search = ref('')
const areaFilter = ref<string | null>(null)
const showChores = ref(false)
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
        <DashboardAppsTab :error="[appsRes?.error, appsRes?.inboxError].filter(Boolean).join('; ') || null" :pending="appsStatus === 'pending'" :cards="appCards" />
      </template>
      <template #to-test>
        <DashboardToTestTab v-model:filter="appFilter" :error="totest?.error" :pending="totestStatus === 'pending'" :apps="apps" :groups="groups" />
      </template>
      <template #decisions>
        <DashboardDecisionsTab v-model:expanded="expanded" :error="decisionsRes?.error" :pending="decisionsStatus === 'pending'" :decisions="decisions" :open-questions="openQuestions" />
      </template>
      <template #changelog>
        <DashboardChangelogTab v-model:search="search" v-model:area="areaFilter" v-model:show-chores="showChores" :error="changelogRes?.error" :pending="changelogStatus === 'pending'" :areas="areas" :rows="filteredRows" />
      </template>
      <template #clock>
        <DashboardClockTab :error="clockRes?.error" :pending="clockStatus === 'pending'" :rows="clockRows" />
      </template>
      <template #pipeline>
        <DashboardPipelineTab :error="boardRes?.error" :pending="boardStatus === 'pending'" :rows="boardRows" :read-at="boardRes?.readAt" />
      </template>
      <template #map>
        <DashboardMapTab :error="mapRes?.error" :pending="mapStatus === 'pending'" :nodes="mapNodes" />
      </template>
    </UTabs>
  </UContainer>
</template>
