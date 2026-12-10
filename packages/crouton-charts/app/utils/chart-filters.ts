/**
 * Page chart filters (#3949) — pure, no Nuxt imports, so tests import it directly.
 *
 * A chart preset declares the filters it understands (`ChartPreset.filters`).
 * The page's filter bar holds one `ChartFilterState`; each preset chart turns it
 * into its fetch query with `buildChartQuery`, sending only what it declared:
 * a period → `from` / `to` (YYYY-MM-DD, whole days), a select → `<key>=<value>`.
 */

export type ChartFilterDef =
  | { key: string, type: 'period' }
  | {
    key: string
    type: 'select'
    /** i18n key (or plain text) for the field label */
    label: string
    /** Path with a `{teamId}` placeholder → `{ items: { value, label }[] }` */
    optionsApi: string
  }

export type ChartSelectFilterDef = Extract<ChartFilterDef, { type: 'select' }>

export type ChartPeriod = 'all' | 'thisMonth' | 'last3Months' | 'thisYear' | 'lastYear' | 'custom'

/** The periods in the order the bar lists them. */
export const CHART_PERIODS: ChartPeriod[] = ['all', 'thisMonth', 'last3Months', 'thisYear', 'lastYear', 'custom']

export interface ChartFilterState {
  period: ChartPeriod
  /** Only used when `period === 'custom'` */
  from?: string
  to?: string
  /** Select filter values by def key; '' = no filter */
  values: Record<string, string>
}

export interface ChartRange { from?: string, to?: string }

const pad = (n: number) => String(n).padStart(2, '0')

/** A local calendar date as YYYY-MM-DD (no toISOString: that shifts to UTC). */
function ymd(y: number, m0: number, d: number): string {
  const date = new Date(y, m0, d)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Does (y, month 1-12, d) name a real day (no roll-over like 31 Feb → 3 Mar)? */
function isRealDay(y: number, mo: number, d: number): boolean {
  const date = new Date(y, mo - 1, d)
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d
}

/** True for a `YYYY-MM-DD` string that is a real calendar date. */
export function isValidDay(value: unknown): value is string {
  const m = typeof value === 'string' ? DAY_RE.exec(value) : null
  return m ? isRealDay(Number(m[1]), Number(m[2]), Number(m[3])) : false
}

/** The fixed periods: year + month (0-based) of today → first..last day. */
const PERIOD_RANGES: Partial<Record<ChartPeriod, (y: number, m: number) => ChartRange>> = {
  thisMonth: (y, m) => ({ from: ymd(y, m, 1), to: ymd(y, m + 1, 0) }),
  last3Months: (y, m) => ({ from: ymd(y, m - 2, 1), to: ymd(y, m + 1, 0) }),
  thisYear: y => ({ from: ymd(y, 0, 1), to: ymd(y, 11, 31) }),
  lastYear: y => ({ from: ymd(y - 1, 0, 1), to: ymd(y - 1, 11, 31) })
}

/** A custom range keeps only the ends that are real days. */
function customRange(custom: ChartRange = {}): ChartRange {
  const range: ChartRange = {}
  for (const end of ['from', 'to'] as const) {
    if (isValidDay(custom[end])) range[end] = custom[end]
  }
  return range
}

/** The first..last day a period covers, relative to `today` (local calendar). `all` → `{}`. */
export function periodToRange(period: ChartPeriod, today: Date = new Date(), custom?: ChartRange): ChartRange {
  if (period === 'custom') return customRange(custom)
  const fixed = PERIOD_RANGES[period]
  return fixed ? fixed(today.getFullYear(), today.getMonth()) : {}
}

/** The query part one declared filter adds. */
function filterQuery(def: ChartFilterDef, state: ChartFilterState, today: Date): Record<string, string> {
  if (def.type === 'period') return { ...periodToRange(state.period, today, { from: state.from, to: state.to }) }
  const value = state.values?.[def.key]
  return value ? { [def.key]: value } : {}
}

/** The fetch query for one chart: only the filters it declared, only non-empty values. */
export function buildChartQuery(
  declared: ChartFilterDef[] | undefined,
  state: ChartFilterState,
  today: Date = new Date()
): Record<string, string> {
  return Object.assign({}, ...(declared ?? []).map(def => filterQuery(def, state, today)))
}

export function selectFiltersOf(defs: ChartFilterDef[] | undefined): ChartSelectFilterDef[] {
  return (defs ?? []).filter((d): d is ChartSelectFilterDef => d.type === 'select')
}

export function hasPeriodFilter(defs: ChartFilterDef[] | undefined): boolean {
  return (defs ?? []).some(d => d.type === 'period')
}
