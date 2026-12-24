<script setup lang="ts">
import { questionCards, summaryFor } from '~/utils/questions'

const { data, error } = await useLoopData()

// Four questions, answered from the numbers per 10 finished epics (#5683).
const cards = computed(() => questionCards(data.value?.periods ?? []))
const summary = computed(() => summaryFor(data.value?.periods ?? []))
</script>

<template>
  <UContainer class="max-w-6xl space-y-4 py-6">
    <header class="space-y-1">
      <h1 class="text-xl font-semibold">Loop Station</h1>
      <p class="text-base">{{ summary }}</p>
    </header>

    <p v-if="error" class="text-sm text-error">Failed to load data: {{ String(error) }}</p>

    <p class="text-sm text-muted">Every point is the time in which 10 epics were finished. All pipeline work in that time counts.</p>

    <section class="grid gap-4 md:grid-cols-2">
      <QuestionCard v-for="card in cards" :key="card.id" :card="card" />
    </section>

    <section class="grid gap-4 md:grid-cols-2">
      <UCard>
        <template #header>
          <h2 class="text-sm font-semibold">The text every run starts with</h2>
          <p class="text-sm text-muted">Every run reads this text before it starts. Shorter is cheaper. Look at it when the line jumps up.</p>
        </template>
        <BudgetTrend :history="data?.history ?? []" />
      </UCard>

      <UCard>
        <template #header>
          <h2 class="text-sm font-semibold">What the reviewers caught</h2>
          <p class="text-sm text-muted">Problems the automatic reviewers found in this period.</p>
        </template>
        <ReviewCatches :board="data?.accountability ?? { gates: [], qualityGates: [] }" />
      </UCard>
    </section>

    <footer class="text-center text-xs text-muted">
      Numbers come from writeups/loop-station/epic-blocks.json (one period per 10 finished epics), history.jsonl (one record per merge) and findings.jsonl.
    </footer>
  </UContainer>
</template>
