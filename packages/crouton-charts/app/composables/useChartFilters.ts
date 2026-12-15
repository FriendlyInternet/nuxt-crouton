/**
 * Per-page chart filter state (#3949).
 *
 * One state per route path, shared by the page's filter bar
 * (`chartFiltersBlock`) and every preset chart on it. Each preset chart
 * registers its preset id, so the bar knows which filters the page's charts
 * declare. Registration is counted: two charts with the same preset don't
 * unregister each other.
 */
import type { ChartFilterDef, ChartFilterState, ChartPeriod } from '../utils/chart-filters'
import type { ChartPreset } from './useCroutonChartRegistry'

export function useChartFilters() {
  const route = useRoute()
  const path = route.path
  const state = useState<ChartFilterState>(`crouton-chart-filters:${path}`, () => ({ period: 'all', values: {} }))
  const registered = useState<Record<string, number>>(`crouton-chart-filter-presets:${path}`, () => ({}))
  const chartPresets = useState<ChartPreset[]>('crouton-chart-presets', () => [])

  function registerPreset(id: string) {
    registered.value = { ...registered.value, [id]: (registered.value[id] ?? 0) + 1 }
  }

  function unregisterPreset(id: string) {
    const next = { ...registered.value }
    const n = (next[id] ?? 0) - 1
    if (n > 0) next[id] = n
    else delete next[id]
    registered.value = next
  }

  function presetFilters(id: string): ChartFilterDef[] {
    return chartPresets.value.find(p => p.id === id)?.filters ?? []
  }

  /** The registered presets' filters, deduped by key, period first. */
  const filters = computed<ChartFilterDef[]>(() => {
    const all = Object.keys(registered.value).flatMap(presetFilters)
    const unique = all.filter((def, i) => all.findIndex(d => d.key === def.key) === i)
    const isPeriod = (d: ChartFilterDef) => d.type === 'period'
    return [...unique.filter(isPeriod), ...unique.filter(d => !isPeriod(d))]
  })

  function setPeriod(period: ChartPeriod) {
    state.value = { ...state.value, period }
  }

  function setRange(range: { from?: string, to?: string }) {
    state.value = { ...state.value, ...range }
  }

  function setValue(key: string, value: string) {
    state.value = { ...state.value, values: { ...state.value.values, [key]: value } }
  }

  function reset() {
    state.value = { period: 'all', values: {} }
  }

  const active = computed(() =>
    state.value.period !== 'all' || Object.values(state.value.values).some(Boolean)
  )

  return { state, filters, registerPreset, unregisterPreset, setPeriod, setRange, setValue, reset, active }
}
