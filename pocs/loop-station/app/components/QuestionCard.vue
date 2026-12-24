<script setup lang="ts">
import type { CountRow, QuestionCardModel, QuestionListRow } from '~/utils/questions'

// One of the four questions (#5683). Every text comes from utils/questions.ts; this only lays it out.
const props = defineProps<{ card: QuestionCardModel }>()

const counted = (rows: CountRow[]): QuestionListRow[] =>
  rows.map(r => ({ key: r.id, name: r.name, text: String(r.count), muted: false }))

// The lists under the card, only those with rows.
const lists = computed(() => {
  const c = props.card
  return [
    { title: 'Most common reasons', rows: counted(c.reasons ?? []), note: 'A PR can fail on more than one.' },
    { title: 'Kinds of repair', rows: counted(c.repairs ?? []), note: undefined },
    {
      title: 'Per kind of run',
      rows: (c.stages ?? []).map(s => ({ key: s.stage, name: s.name, text: s.text, muted: s.median == null })),
      note: undefined
    }
  ].filter(l => l.rows.length)
})
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="text-base font-semibold">{{ card.question }}</h2>
    </template>

    <div class="space-y-3">
      <p v-if="card.notMeasured" class="text-sm text-muted">{{ card.sentence }}</p>
      <div v-else>
        <p class="text-2xl font-semibold">{{ card.value }}</p>
        <p class="text-sm">{{ card.sentence }}</p>
      </div>

      <p v-if="card.directionText" class="text-sm text-muted">{{ card.directionText }}</p>

      <p v-if="card.todo" class="text-sm"><span class="font-semibold">What to do:</span> {{ card.todo }}</p>

      <QuestionChart :points="card.points" :pct="card.pct" :label="card.question" />

      <QuestionList v-for="l in lists" :key="l.title" :title="l.title" :rows="l.rows" :note="l.note" />
    </div>
  </UCard>
</template>
