/**
 * #3949 — the page filter bar: period → from/to, and a chart sends only the
 * filters its preset declares. Pure helpers, no Nuxt.
 */
import { describe, it, expect } from 'vitest'
import { periodToRange, buildChartQuery, selectFiltersOf, hasPeriodFilter, type ChartFilterDef } from '../app/utils/chart-filters'

const today = new Date(2026, 10, 16) // 16 Nov 2026, local calendar
const period: ChartFilterDef = { key: 'period', type: 'period' }
const locations: ChartFilterDef = { key: 'locations', type: 'select', label: 'x.location', optionsApi: '/api/{teamId}/opts?key=location' }

describe('periodToRange (#3949)', () => {
  // covers: T1
  it('turns each preset period into whole local days', () => {
    expect(periodToRange('thisYear', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' })
    expect(periodToRange('thisMonth', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(periodToRange('last3Months', today)).toEqual({ from: '2026-09-01', to: '2026-11-30' })
    expect(periodToRange('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' })
    expect(periodToRange('all', today)).toEqual({})
  })

  // covers: T1
  it('last3Months crosses a year boundary; thisMonth knows February', () => {
    expect(periodToRange('last3Months', new Date(2026, 0, 5))).toEqual({ from: '2025-11-01', to: '2026-01-31' })
    expect(periodToRange('thisMonth', new Date(2028, 1, 10))).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  // covers: T1
  it('custom keeps valid dates and drops invalid ones', () => {
    expect(periodToRange('custom', today, { from: '2026-03-01', to: '2026-04-15' })).toEqual({ from: '2026-03-01', to: '2026-04-15' })
    expect(periodToRange('custom', today, { from: '2026-02-31', to: 'garbage' })).toEqual({})
    expect(periodToRange('custom', today, { from: '2026-03-01', to: '2026-13-01' })).toEqual({ from: '2026-03-01' })
    expect(periodToRange('custom', today)).toEqual({})
  })
})

describe('buildChartQuery (#3949)', () => {
  // covers: T2
  it('sends only the declared filters', () => {
    const state = { period: 'thisYear' as const, values: { locations: 'x', statuses: 'confirmed' } }
    expect(buildChartQuery([period, locations], state, today)).toEqual({ from: '2026-01-01', to: '2026-12-31', locations: 'x' })
  })

  // covers: T3
  it('an empty value, period all, or nothing declared sends nothing', () => {
    expect(buildChartQuery([period, locations], { period: 'all', values: { locations: '' } }, today)).toEqual({})
    expect(buildChartQuery(undefined, { period: 'thisYear', values: { locations: 'x' } }, today)).toEqual({})
    expect(buildChartQuery([locations], { period: 'thisYear', values: {} }, today)).toEqual({})
  })

  // covers: T3
  it('custom period passes its from/to through', () => {
    expect(buildChartQuery([period], { period: 'custom', from: '2026-05-01', to: '', values: {} }, today)).toEqual({ from: '2026-05-01' })
  })

  it('selectFiltersOf / hasPeriodFilter help the bar', () => {
    expect(selectFiltersOf([period, locations])).toEqual([locations])
    expect(hasPeriodFilter([period, locations])).toBe(true)
    expect(hasPeriodFilter([locations])).toBe(false)
    expect(hasPeriodFilter(undefined)).toBe(false)
  })
})
