<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'

type Row = { name: string; tokens: number }
const props = defineProps<{ rows: Row[] }>()

const sorted = computed(() => [...props.rows].sort((a, b) => b.tokens - a.tokens).slice(0, 14))
const k = (n: number) => (n / 1000).toFixed(1) + 'k'

const columns: TableColumn<Row>[] = [
  { accessorKey: 'name', header: 'Skill' },
  {
    accessorKey: 'tokens',
    header: 'Tokens',
    cell: ({ row }) => k(row.original.tokens),
    meta: { class: { th: 'text-right', td: 'text-right' } }
  }
]
</script>

<template>
  <div class="space-y-3">
    <UTable :data="sorted" :columns="columns" />
    <p class="text-xs text-muted">
      A skill's text loads only when the skill is used, not on every run. Usage isn't counted for chats or for skills read with the shell, so this shows size only.
    </p>
  </div>
</template>
