<script setup lang="ts">
/**
 * CroutonBookingsLayoutChart — a bookings chart as an atomic layout block
 * (`bookings-chart`, #2604), fed by the `bookings` layout store.
 *
 * Props in: the store's `filters` and the copy's `scope`, plus the block's own
 * `preset` setting (one of the `bookings:*` chart presets from `plugins/charts.ts`).
 * It draws `CroutonChartsWidget` with the filters as the endpoint query
 * (`utils/chart-query.ts`), so the server counts exactly what the list shows; the
 * Widget fetches again when the query changes. Without the crouton-charts layer,
 * or with an unknown preset, it shows a one-line hint instead.
 */
import { computed } from 'vue'
import type { BookingsFilterState } from '../../composables/useBookingsStore'
import { chartQuery } from '../../utils/chart-query'

const props = withDefaults(defineProps<{
  filters?: BookingsFilterState
  scope?: 'team' | 'personal'
  /** Setting: which bookings chart preset to draw. */
  preset?: string
}>(), {
  filters: () => ({ statuses: [], locations: [], showCancelled: false }),
  scope: 'team',
  preset: 'bookings:by-date',
})

const { t } = useT()

interface ChartPresetConfig {
  apiPath?: string
  type?: 'bar' | 'line' | 'area' | 'donut'
  xField?: string
  yFields?: string
  title?: string
}

// The crouton-charts preset registry's state (fixed key), read without importing that layer.
const presets = useState<{ id: string, config: ChartPresetConfig }[]>('crouton-chart-presets', () => [])
const config = computed(() => presets.value.find(p => p.id === (props.preset || 'bookings:by-date'))?.config ?? null)

const chartsInstalled = !!(useAppConfig() as { croutonApps?: Record<string, unknown> }).croutonApps?.charts
const query = computed(() => chartQuery(props.filters, props.scope))
</script>

<template>
  <div class="@container [&_:focus-visible]:-outline-offset-3">
    <p v-if="!chartsInstalled" class="text-sm text-muted text-center p-4">
      {{ t('bookings.charts.needsCharts') }}
    </p>
    <p v-else-if="!config" class="text-sm text-muted text-center p-4">
      {{ t('bookings.charts.unknownPreset') }}
    </p>
    <CroutonChartsWidget
      v-else
      :api-path="config.apiPath"
      :type="config.type"
      :x-field="config.xField"
      :y-fields="config.yFields"
      :title="config.title"
      :query="query"
    />
  </div>
</template>
