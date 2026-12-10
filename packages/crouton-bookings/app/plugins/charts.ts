/**
 * Bookings Chart Presets
 *
 * Registers pre-configured booking charts in the crouton-charts preset registry.
 * Only active when @fyit/crouton-charts is also installed (gracefully degrades).
 *
 * Each preset points to an aggregation endpoint that returns pre-grouped data,
 * ready for CroutonChartsWidget to render without any manual field configuration.
 *
 * Each preset declares the page filters it follows (#3949, crouton-charts
 * `chartFiltersBlock`). Literals inline: this plugin may not import
 * crouton-charts types (bookings also loads alone).
 */
const period = { key: 'period', type: 'period' as const }
const locations = {
  key: 'locations',
  type: 'select' as const,
  label: 'bookings.charts.filters.location',
  optionsApi: '/api/crouton-bookings/teams/{teamId}/charts/filter-options?key=location'
}
const statuses = {
  key: 'statuses',
  type: 'select' as const,
  label: 'bookings.charts.filters.status',
  optionsApi: '/api/crouton-bookings/teams/{teamId}/charts/filter-options?key=status'
}

export default defineNuxtPlugin(() => {
  try {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore Optional auto-import from crouton-charts: unresolved when bookings loads alone, resolved when both layers load
    const { registerChartPreset } = useCroutonChartRegistry()

    registerChartPreset({
      id: 'bookings:by-date',
      name: 'Bookings by Date',
      description: 'Monthly booking volume',
      icon: 'i-lucide-calendar',
      package: 'crouton-bookings',
      config: {
        apiPath: '/api/crouton-bookings/teams/{teamId}/charts/bookings-by-date',
        type: 'bar',
        xField: 'date',
        yFields: 'count',
        title: 'bookings.charts.byDate.title'
      },
      filters: [period, locations, statuses]
    })

    registerChartPreset({
      id: 'bookings:by-location',
      name: 'Bookings by Location',
      description: 'Total bookings per location',
      icon: 'i-lucide-map-pin',
      package: 'crouton-bookings',
      config: {
        apiPath: '/api/crouton-bookings/teams/{teamId}/charts/bookings-by-location',
        type: 'bar',
        xField: 'location',
        yFields: 'count',
        title: 'bookings.charts.byLocation.title'
      },
      filters: [period, statuses]
    })

    registerChartPreset({
      id: 'bookings:by-status',
      name: 'Bookings by Status',
      description: 'Distribution of booking statuses',
      icon: 'i-lucide-pie-chart',
      package: 'crouton-bookings',
      config: {
        apiPath: '/api/crouton-bookings/teams/{teamId}/charts/bookings-by-status',
        type: 'donut',
        xField: 'status',
        yFields: 'count',
        title: 'bookings.charts.byStatus.title'
      },
      filters: [period, locations]
    })

    registerChartPreset({
      id: 'bookings:by-slot',
      name: 'Bookings by Slot',
      description: 'Popular time slots',
      icon: 'i-lucide-clock',
      package: 'crouton-bookings',
      config: {
        apiPath: '/api/crouton-bookings/teams/{teamId}/charts/bookings-by-slot',
        type: 'bar',
        xField: 'slot',
        yFields: 'count',
        title: 'bookings.charts.bySlot.title'
      },
      filters: [period, locations, statuses]
    })

    registerChartPreset({
      id: 'bookings:by-group',
      name: 'Bookings by Group',
      description: 'Breakdown by age group or category',
      icon: 'i-lucide-users',
      package: 'crouton-bookings',
      config: {
        apiPath: '/api/crouton-bookings/teams/{teamId}/charts/bookings-by-group',
        type: 'bar',
        xField: 'group',
        yFields: 'count',
        title: 'bookings.charts.byGroup.title'
      },
      filters: [period, locations, statuses]
    })
  }
  catch {
    // crouton-charts not installed — skip preset registration
  }
})
