<script setup lang="ts">
const { data, pending, error } = await useLoopData()

const k = (n: number) => (n / 1000).toFixed(1) + 'k'
const latest = computed(() => data.value?.latest ?? null)

// KPI readouts (KoDisplay = 7-segment screens).
const kpis = computed(() => {
  const l = latest.value
  return [
    { label: 'ALWAYS-ON', value: l ? k(l.totals.alwaysOnTokens) : '—', unit: 'tok' },
    { label: 'REDUNDANCY', value: l ? `${l.redundancy.pct}` : '—', unit: '%' }
  ]
})
</script>

<template>
  <div class="station">
    <!-- header -->
    <header class="hdr">
      <div class="hdr__brand">
        <div class="hdr__logo"><KoLed color="green" state="alive" size="lg" /></div>
        <div>
          <h1 class="hdr__title">LOOP&nbsp;STATION</h1>
          <div class="hdr__sub">context every run starts with, and review catches</div>
        </div>
      </div>
      <div class="hdr__meta">
        <span v-if="latest">data from {{ latest.generatedAt.slice(0, 10) }} · <template v-if="latest.pr">PR {{ latest.pr }}</template><template v-else>commit {{ latest.commit?.slice(0, 7) }}</template></span>
        <span class="hdr__live"><KoLed color="green" state="pulse" size="sm" /> read-only</span>
      </div>
    </header>

    <p v-if="error" class="err">Failed to load data: {{ String(error) }}</p>

    <!-- KPI row -->
    <section class="kpis">
      <KoPanel v-for="kpi in kpis" :key="kpi.label" class="kpi">
        <div class="kpi__inner">
          <div class="kpi__lbl">{{ kpi.label }}</div>
          <div class="kpi__val">{{ kpi.value }}<span class="kpi__unit">{{ kpi.unit }}</span></div>
        </div>
      </KoPanel>
    </section>

    <!-- budget + scorecard -->
    <section class="grid grid--2">
      <KoPanel class="panel">
        <div class="panel__inner">
          <h2 class="panel__h">Context budget · CLAUDE.md + imports <span class="tag">tokens / merge</span></h2>
          <BudgetTrend :history="data?.history ?? []" />
        </div>
      </KoPanel>
      <KoPanel class="panel">
        <div class="panel__inner">
          <h2 class="panel__h">Scorecard <span class="tag">deterministic · bands</span></h2>
          <Scorecard v-if="latest" :record="latest" />
          <p v-else class="muted">No inventory record yet.</p>
        </div>
      </KoPanel>
    </section>

    <!-- biggest skills (size only, #5480) -->
    <section class="grid">
      <KoPanel class="panel">
        <div class="panel__inner">
          <h2 class="panel__h">Biggest skills · size <span class="tag">usage not counted yet</span></h2>
          <InventoryTable :rows="data?.skillSizes ?? []" />
        </div>
      </KoPanel>
    </section>

    <!-- first build review share, per week (#5559, #5572) -->
    <section class="grid">
      <KoPanel class="panel">
        <div class="panel__inner">
          <h2 class="panel__h">Approved at the first build review <span class="tag">first go / all first answers</span></h2>
          <FirstReviewPanel :weeks="data?.firstReviews ?? []" />
        </div>
      </KoPanel>
    </section>

    <!-- what the reviewers caught (#1570, #5572) -->
    <section class="grid">
      <KoPanel class="panel">
        <div class="panel__inner">
          <h2 class="panel__h">What the reviewers caught <span class="tag">counted in PRs</span></h2>
          <ReviewCatches :board="data?.accountability ?? { gates: [], qualityGates: [] }" />
        </div>
      </KoPanel>
    </section>

    <footer class="foot">
      Numbers come from writeups/loop-station/history.jsonl (one record per merge), first-reviews.json and findings.jsonl.
    </footer>
  </div>
</template>

<style scoped>
.station { max-width: 1180px; margin: 0 auto; padding: 22px 22px 40px; }
.hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
.hdr__brand { display: flex; align-items: center; gap: 14px; }
.hdr__logo { width: 34px; height: 34px; border-radius: 8px; background: #171717; display: grid; place-items: center; box-shadow: var(--ko-shadow-drop); }
.hdr__title { margin: 0; font-family: var(--mono); font-size: 22px; font-weight: 700; letter-spacing: .06em; color: var(--ko-text-light); }
.hdr__sub { font-size: 11px; color: var(--ko-text-label); letter-spacing: .04em; }
.hdr__meta { display: flex; align-items: center; gap: 16px; font-family: var(--mono); font-size: 11px; color: var(--ko-text-label); }
.hdr__live { display: flex; align-items: center; gap: 6px; }
.kpis { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin-bottom: 14px; }
.kpi__inner { padding: 4px 6px; }
.kpi__lbl { font-size: 10px; letter-spacing: .14em; color: var(--ko-text-label); }
.kpi__val { font-family: var(--mono); font-size: 28px; font-weight: 600; color: var(--ko-text-light); margin-top: 6px; }
.kpi__unit { font-size: 12px; color: var(--ko-text-label); margin-left: 4px; }
.grid { display: grid; gap: 14px; margin-bottom: 14px; }
.grid--2 { grid-template-columns: 1fr 1fr; }
.panel__inner { padding: 4px 8px 8px; width: 100%; }
.panel__h { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 0 0 14px; font-size: 10.5px; letter-spacing: .16em; text-transform: uppercase; color: var(--ko-text-label); font-weight: 600; }
.panel__h .tag { color: #5a6675; letter-spacing: .03em; text-transform: none; font-family: var(--mono); font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.muted { color: var(--ko-text-label); font-size: 12px; }
.err { color: var(--ko-accent-red); font-family: var(--mono); font-size: 12px; }
.foot { margin-top: 22px; text-align: center; color: var(--ko-text-label); font-size: 10.5px; }
@media (max-width: 860px) {
  .grid--2 { grid-template-columns: 1fr; }
}
</style>
