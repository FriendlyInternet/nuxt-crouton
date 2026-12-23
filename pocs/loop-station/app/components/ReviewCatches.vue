<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { Accountability } from '~/composables/useLoopData'
import { caughtRows, type CaughtRow } from '~/utils/reviews'

const props = defineProps<{ board: Accountability }>()

const groups = computed(() => {
  const { serious, cleanups } = caughtRows(props.board?.gates ?? [], props.board?.qualityGates ?? [])
  return [
    { title: 'PRs with a serious problem', rows: serious },
    { title: 'PRs with clean-ups', rows: cleanups }
  ]
})

const columns: TableColumn<CaughtRow>[] = [
  { accessorKey: 'label', header: 'Reviewer' },
  { accessorKey: 'prs', header: 'PRs', meta: { class: { th: 'text-right', td: 'text-right' } } }
]
</script>

<template>
  <div class="space-y-4">
    <section v-for="g in groups" :key="g.title">
      <h3 class="text-sm font-semibold">{{ g.title }}</h3>
      <UTable :data="g.rows" :columns="columns" empty="None yet." />
    </section>
    <p class="text-xs text-muted">Counted once per PR, when that PR is merged.</p>
  </div>
</template>
