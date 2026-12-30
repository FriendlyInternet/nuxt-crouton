<script setup lang="ts">
// The GitHub notes on top of the map (`/`) and the inbox (`/inbox`) (#6028): the line saying when GitHub was last
// read (components/ReadAt.vue, #5736), then the yellow banner while CI jobs wait for GitHub's rate limit (#4909).
// One copy for both pages. It reads both on mount and again whenever `tick` changes, so the page keeps its one
// 30 s timer (it bumps `tick`). A failed read keeps the last value. Reads: utils/github-notes.ts `readGithubNotes`.
import type { ReadAtRecord } from '~~/shared/read-at'
import { readGithubNotes, type GhWaits } from '~/utils/github-notes'

const props = defineProps<{ tick: number }>()

const waits = ref<GhWaits>({ until: null, jobs: [] })
const showWaitJobs = ref(false)
// undefined until the first answer: ReadAt then shows nothing.
const readAt = ref<ReadAtRecord | null | undefined>(undefined)

function read() {
  return readGithubNotes({
    getWaits: () => $fetch<{ data: GhWaits | null }>('/api/status/gh-wait'),
    getReadAt: () => $fetch<{ data: ReadAtRecord | null }>('/api/cards/read-at'),
    update: (patch) => {
      if (patch.waits !== undefined) waits.value = patch.waits
      if (patch.readAt !== undefined) readAt.value = patch.readAt
    }
  })
}

onMounted(read)
watch(() => props.tick, read)

const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
const waitTitle = computed(() => {
  const n = waits.value.jobs.length
  return `Waiting for GitHub until ${hhmm(waits.value.until)}${n > 1 ? ` · ${n} jobs` : ''}`
})
</script>

<template>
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
</template>
