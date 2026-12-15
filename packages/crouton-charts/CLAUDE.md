# CLAUDE.md - @fyit/crouton-charts

## Package Purpose

Chart visualizations for Nuxt Crouton applications. Wraps `nuxt-charts` (free base module with BarChart, LineChart, AreaChart, DonutChart) and connects chart components to crouton collections via `useCollectionChart`. Provides `CroutonChartsWidget` as a zero-config collection chart with auto-detection of numeric fields.

## Key Files

| File | Purpose |
|------|---------|
| `app/composables/useCollectionChart.ts` | Fetch + transform collection data for charting (auto-detects numeric fields) |
| `app/composables/useChartPalette.ts` | **Theme-aware series colors** (#1483): resolves `--ui-primary` (an OKLCH string) at runtime and returns a reactive `colorAt(index, total)`. Client-only + reactive to dark-mode / theme swaps (MutationObserver on `<html>`); SSR falls back to the static palette. `var()` can't go in an SVG `fill`/`stop-color`, so the primary must be a resolved literal — Nuxt UI already stores it as OKLCH, which renders directly, so **no color library is needed** |
| `app/utils/chart-constants.ts` | `CHART_COLOR_PALETTE` (static fallback) + `buildThemePalette(primary, count)` / `parseOklch` / `getChartColor(i, total, primary?)`. Palette derivation: 1 series → the primary; chromatic multi → series 0 = primary, rest sweep hue evenly at the same L/C; grayscale primary (chroma < 0.03, e.g. eink theme) → a lightness ramp so series stay distinct; no primary → the static 10-hue palette |
| `app/components/Widget.vue` | `CroutonChartsWidget` - collection-driven chart component |
| `app/utils/chart-filters.ts` | **Page chart filters (#3949)** — pure, no Nuxt: `ChartFilterDef` (`{ key, type: 'period' }` or `{ key, type: 'select', label, optionsApi }`, `optionsApi` a path with `{teamId}` → `{ items: { value, label }[] }`), `ChartFilterState`, `CHART_PERIODS`, `periodToRange` (local calendar → `from`/`to` YYYY-MM-DD; `all` → none; `custom` keeps only real days) and `buildChartQuery` (sends only the filters a chart declares, only non-empty values). Test `test/chart-filters.test.ts` |
| `app/composables/useChartFilters.ts` | Per-page filter state (`useState` keyed by route path) shared by the filter bar and the page's preset charts; each preset chart registers its preset (counted) so `filters` lists what the page's charts declare, deduped by key, period first; `setPeriod` / `setRange` / `setValue` / `reset` / `active` |
| `app/components/Blocks/ChartFiltersBlockRender.vue` | The `chartFiltersBlock` page block — one filter bar (period + each select filter + clear button); hidden when no chart on the page declares a filter. Presets declare `filters` (`ChartPreset.filters`); `ChartBlockRender` sends `buildChartQuery(preset.filters, state)` as the Widget's `query`, so a chart ignores filters it doesn't declare. Options fetched per team + locale (`useAsyncData`, team in the key). Editor view: `ChartFiltersBlockView.vue` (placeholder card). Collection-mode charts don't follow it |
| `nuxt.config.ts` | Layer config (extends crouton-core, registers nuxt-charts module), ships en/nl/fr i18n (`i18n/locales`) |
| `crouton.manifest.ts` | Package manifest for the crouton registry |

## CroutonChartsWidget Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `collection` | `string` | **required** | Collection key (e.g. `'blogPosts'`) |
| `type` | `'bar'\|'line'\|'area'\|'donut'` | `'bar'` | Chart type |
| `xField` | `string?` | auto from `display.title` | Field used as X axis |
| `yFields` | `string?` | auto-detected numeric | Comma-separated field names for Y values |
| `title` | `string?` | — | Optional heading above chart; an i18n key or plain text (rendered with `t(title, title)`) |
| `height` | `number` | `300` | Chart height in pixels |
| `stacked` | `boolean` | `false` | Stack series (bar/area only) |
| `orientation` | `'vertical'\|'horizontal'` | `'vertical'` | Chart orientation |

A single-series chart hides its legend; bar charts get one x tick per bar, and x labels follow the tick value (row index) via `app/utils/chart-axis.ts` (`xTickLabel`, `rowTicks`; test `test/chart-axis.test.ts`). `useCollectionChart` sends the page's `locale` in the fetch query and refetches when it changes, so endpoint labels follow the site language (#4565; test `test/use-collection-chart.test.ts`).

## Usage

### Standalone

```vue
<!-- Auto-detects numeric fields -->
<CroutonChartsWidget collection="monthlySales" type="bar" />

<!-- Explicit fields -->
<CroutonChartsWidget
  collection="monthlySales"
  type="line"
  x-field="month"
  y-fields="revenue,expenses"
  title="Monthly P&L"
  :height="400"
/>
```

### In nuxt.config.ts

```typescript
export default defineNuxtConfig({
  extends: ['@fyit/crouton-charts']
})
```

### useCollectionChart composable

```typescript
const { chartData, categories, pending, error, refresh } = useCollectionChart(
  'monthlySales',
  { xField: 'month', yFields: ['revenue', 'expenses'], limit: 50 }
)
```

## Adding Premium Charts

The base package includes 4 chart types from `nuxt-charts`. Premium charts (e.g., CalendarChart, ScatterChart) are downloaded as Vue source files via the CLI:

```bash
# Install CLI (one-time)
pnpm add -g nuxt-charts-cli

# Authenticate with your All-Access Pass token
nuxt-charts config set-token <your-token>

# Download a premium chart into your app
nuxt-charts add calendar
# → creates CalendarChart.vue in your project's components/
```

## Architecture

```
useCollectionChart(collection, options)
  → getConfig() for apiPath + display.title
  → useTeamContext() for teamId
  → $fetch(apiPath) for data
  → auto-detect numeric fields (if yFields not provided)
  → transform rows → [{ xField: value, yField1: num, yField2: num }]
  → assign colors via useChartPalette().colorAt (theme primary-derived, #1483)
  → return { chartData, categories, pending, error, refresh }
         ↓
CroutonChartsWidget
  → parses yFields prop (comma-separated string)
  → renders BarChart | LineChart | AreaChart | DonutChart
  → shows USkeleton while pending
  → shows UAlert on error
```

## Dependencies

- **Extends**: `@fyit/crouton-core`
- **npm**: `nuxt-charts` (BarChart, LineChart, AreaChart, DonutChart)
- **Peer**: `@nuxt/ui` (for USkeleton, UAlert, UIcon)

## Testing

```bash
pnpm typecheck && pnpm typecheck:packages  # from the repo root; see root CLAUDE.md "Post-change checks"
pnpm test           # Run vitest unit tests
```
