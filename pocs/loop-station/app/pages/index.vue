<script setup lang="ts">
const { data, pending, error } = await useLoopData()

const k = (n: number) => (n / 1000).toFixed(1) + 'k'
const latest = computed(() => data.value?.latest ?? null)

// The two headline numbers, each in its own card.
const kpis = computed(() => {
  const l = latest.value
  return [
    { label: 'Always-on', value: l ? k(l.totals.alwaysOnTokens) : '—', unit: 'tok' },
    { label: 'Redundancy', value: l ? `${l.redundancy.pct}` : '—', unit: '%' }
  ]
})
</script>

<template>
  <UContainer class="max-w-6xl space-y-4 py-6">
    <header>
      <h1 class="text-xl font-semibold">Loop Station</h1>
      <p class="text-sm text-muted">context every run starts with, and review catches</p>
      <p class="text-xs text-muted">
        <template v-if="latest">data from {{ latest.generatedAt.slice(0, 10) }} · <template v-if="latest.pr">PR {{ latest.pr }}</template><template v-else>commit {{ latest.commit?.slice(0, 7) }}</template> · </template>read-only
      </p>
    </header>

    <p v-if="error" class="text-sm text-error">Failed to load data: {{ String(error) }}</p>

    <section class="grid grid-cols-2 gap-4">
      <UCard v-for="kpi in kpis" :key="kpi.label">
        <p class="text-sm text-muted">{{ kpi.label }}</p>
        <p class="text-2xl font-semibold">{{ kpi.value }}<span class="ms-1 text-sm font-normal text-muted">{{ kpi.unit }}</span></p>
      </UCard>
    </section>

    <section class="grid gap-4 md:grid-cols-2">
      <UCard>
        <template #header>
          <h2 class="text-base font-semibold">Context budget · CLAUDE.md + imports</h2>
          <p class="text-sm text-muted">tokens / merge</p>
        </template>
        <BudgetTrend :history="data?.history ?? []" />
      </UCard>
      <UCard>
        <template #header>
          <h2 class="text-base font-semibold">Scorecard</h2>
          <p class="text-sm text-muted">deterministic · bands</p>
        </template>
        <Scorecard v-if="latest" :record="latest" />
        <p v-else class="text-sm text-muted">No inventory record yet.</p>
      </UCard>
    </section>

    <!-- biggest skills (size only, #5480) -->
    <UCard>
      <template #header>
        <h2 class="text-base font-semibold">Biggest skills · size</h2>
        <p class="text-sm text-muted">usage not counted yet</p>
      </template>
      <InventoryTable :rows="data?.skillSizes ?? []" />
    </UCard>

    <!-- typical tokens per run, per kind, newest saved week (#5667, #5668) -->
    <UCard>
      <template #header>
        <h2 class="text-base font-semibold">Tokens per run</h2>
      </template>
      <RunTokensPanel :weeks="data?.runTokens ?? []" />
    </UCard>

    <!-- first build review share, per week (#5559, #5572) -->
    <UCard>
      <template #header>
        <h2 class="text-base font-semibold">Approved at the first build review</h2>
      </template>
      <FirstReviewPanel :weeks="data?.firstReviews ?? []" />
    </UCard>

    <!-- what the reviewers caught (#1570, #5572) -->
    <UCard>
      <template #header>
        <h2 class="text-base font-semibold">What the reviewers caught</h2>
        <p class="text-sm text-muted">counted in PRs</p>
      </template>
      <ReviewCatches :board="data?.accountability ?? { gates: [], qualityGates: [] }" />
    </UCard>

    <footer class="text-center text-xs text-muted">
      Numbers come from writeups/loop-station/history.jsonl (one record per merge), first-reviews.json, run-tokens.json and findings.jsonl.
    </footer>
  </UContainer>
</template>
