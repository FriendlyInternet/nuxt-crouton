<script setup lang="ts">
/**
 * Chart Filters Block — public renderer (#3949)
 *
 * One filter bar per page. Shows only the filters the page's preset charts
 * declare (period + select filters); every preset chart on the page follows it
 * (`useChartFilters`, keyed by route path). Select options come from each
 * def's `optionsApi`, fetched per team + locale.
 *
 * NOTE: This component must NOT use top-level await (no async setup).
 */
import { CHART_PERIODS, hasPeriodFilter, selectFiltersOf, type ChartPeriod } from '../../utils/chart-filters'

// The block has no settings: the renderer is handed `attrs` but needs none,
// so keep them off the root element.
defineOptions({ inheritAttrs: false })

const { t } = useT()
const { locale } = useI18n()
const { teamId } = useTeamContext()
const { state, filters, setPeriod, setRange, setValue, reset, active } = useChartFilters()

/** USelect can't carry an empty-string value, so "all" is a sentinel that maps to ''. */
const ALL = '__all__'

const showPeriod = computed(() => hasPeriodFilter(filters.value))
const selectDefs = computed(() => selectFiltersOf(filters.value))
const hasAny = computed(() => filters.value.length > 0)

const periodItems = computed(() => CHART_PERIODS.map(p => ({ label: t(`charts.filters.periods.${p}`), value: p })))

const period = computed({
  get: () => state.value.period,
  set: (p: ChartPeriod) => setPeriod(p)
})
const from = computed({
  get: () => state.value.from ?? '',
  set: (v: string) => setRange({ from: v })
})
const to = computed({
  get: () => state.value.to ?? '',
  set: (v: string) => setRange({ to: v })
})

type OptionItem = { value: string, label: string }

// One fetch for all the page's select filters, keyed by the team (and filter
// keys), so the team arriving later re-runs it (see crouton-bookings CLAUDE.md #3751).
const selectKeys = computed(() => selectDefs.value.map(d => d.key).join(','))
const { data: options } = useAsyncData(
  () => `chart-filter-options:${teamId.value ?? 'none'}:${selectKeys.value}:${locale.value}`,
  async () => {
    const out: Record<string, OptionItem[]> = {}
    if (!teamId.value) return out
    await Promise.all(selectDefs.value.map(async (def) => {
      try {
        const res = await $fetch<{ items?: OptionItem[] }>(def.optionsApi.replace('{teamId}', String(teamId.value)), {
          query: { locale: locale.value }
        })
        out[def.key] = res?.items ?? []
      }
      catch {
        out[def.key] = []
      }
    }))
    return out
  },
  { server: false, default: (): Record<string, OptionItem[]> => ({}), watch: [teamId, selectKeys, locale] }
)

function itemsFor(key: string) {
  return [{ label: t('charts.filters.all'), value: ALL }, ...((options.value as Record<string, OptionItem[]> | undefined)?.[key] ?? [])]
}

function valueFor(key: string): string {
  return state.value.values[key] || ALL
}

function onSelect(key: string, value: string) {
  setValue(key, value === ALL ? '' : value)
}
</script>

<template>
  <div v-if="hasAny" class="chart-filters @container">
    <div class="flex flex-wrap items-end gap-3">
      <template v-if="showPeriod">
        <UFormField :label="t('charts.filters.period')">
          <div class="chart-filters-control w-48 @max-sm:w-full">
            <USelect v-model="period" :items="periodItems" class="w-full" />
          </div>
        </UFormField>
        <template v-if="period === 'custom'">
          <UFormField :label="t('charts.filters.from')">
            <div class="chart-filters-control w-40 @max-sm:w-full">
              <UInput v-model="from" type="date" class="w-full" />
            </div>
          </UFormField>
          <UFormField :label="t('charts.filters.to')">
            <div class="chart-filters-control w-40 @max-sm:w-full">
              <UInput v-model="to" type="date" class="w-full" />
            </div>
          </UFormField>
        </template>
      </template>

      <UFormField v-for="def in selectDefs" :key="def.key" :label="t(def.label)">
        <div class="chart-filters-control w-48 @max-sm:w-full">
          <USelect
            :model-value="valueFor(def.key)"
            :items="itemsFor(def.key)"
            class="w-full"
            @update:model-value="(v: string) => onSelect(def.key, v)"
          />
        </div>
      </UFormField>

      <UButton
        v-if="active"
        color="neutral"
        variant="ghost"
        icon="i-lucide-x"
        :label="t('charts.filters.clear')"
        @click="reset"
      />
    </div>
  </div>
</template>
