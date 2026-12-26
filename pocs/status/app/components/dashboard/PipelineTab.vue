<script setup lang="ts">
// Pipeline tab (#4349): every ticket the pipeline is working on, one column per stage, read-only
// (cards can't be dragged; tapping one opens it on GitHub). The page fetches the rows
// (GET /api/status/board) and re-reads them every 30 s while visible; `readAt` is when the card sync last read GitHub (ReadAt.vue).
// On a phone the columns scroll sideways.
import type { Component } from 'vue'
import { shortAge } from '~/utils/dashboard'
import type { BoardRow } from '~/utils/dashboard'
import { PIPELINE_COLUMNS } from '~/utils/pipeline-columns'
import type { ReadAtRecord } from '~~/shared/read-at'

const props = defineProps<{ error?: string | null, pending: boolean, rows: BoardRow[], readAt?: ReadAtRecord | null }>()

const PipelineCard = resolveComponent('DashboardPipelineCard') as Component

// Ticks every 10 s so the card ages move between re-reads.
const now = ref(Date.now())
useIntervalFn(() => { now.value = Date.now() }, 10_000)

const cards = computed(() => props.rows.map(r => ({ ...r, age: shortAge(r.since, now.value) })))
</script>

<template>
  <div class="space-y-3 py-4">
    <ReadAt :read-at="readAt" />
    <DashboardLoadState :error="error" :pending="pending && !rows.length" :empty="pending || rows.length || error ? null : 'Nothing in the pipeline right now.'" />
    <p class="text-xs text-muted">
      {{ rows.length }} {{ rows.length === 1 ? 'ticket' : 'tickets' }}
    </p>
    <div class="overflow-x-auto">
      <CroutonKanban
        :rows="cards"
        collection="pipelineItems"
        group-field="column"
        order-field="order"
        :columns="PIPELINE_COLUMNS"
        :card-component="PipelineCard"
        readonly
      />
    </div>
  </div>
</template>
