<script setup lang="ts">
import type { QuestionListRow } from '~/utils/questions'

// One named list under a question card (#5683): reasons, kinds of repair or kinds of run.

defineProps<{ title: string; rows: QuestionListRow[]; note?: string }>()
</script>

<template>
  <section>
    <h3 class="text-sm font-semibold">{{ title }}</h3>
    <ul class="text-sm">
      <li v-for="r in rows" :key="r.key" class="flex justify-between gap-3">
        <span>{{ r.name }}</span><span :class="r.muted ? 'text-muted' : 'tabular-nums'">{{ r.text }}</span>
      </li>
    </ul>
    <p v-if="note" class="text-xs text-muted">{{ note }}</p>
  </section>
</template>
