/**
 * #2604 — the `bookings-chart` block: the query it sends (`chartQuery`) and its
 * registration in `croutonLayoutBlocks`, whose preset options must match the
 * presets `plugins/charts.ts` registers.
 */
import { describe, it, expect } from 'vitest'
import { chartQuery } from '../app/utils/chart-query'

const g = globalThis as any
g.defineAppConfig = (c: unknown) => c

describe('chartQuery (#2604)', () => {
  // covers: T5
  it('sends the filters; a personal copy adds mine=true; a different filter gives a different query', () => {
    expect(chartQuery({ locations: ['x'], statuses: [], showCancelled: false }, 'team')).toEqual({ showCancelled: 'false', locations: 'x' })
    expect(chartQuery({ locations: ['x'], statuses: [], showCancelled: false }, 'personal')).toEqual({ showCancelled: 'false', locations: 'x', mine: 'true' })
    expect(chartQuery({ locations: ['x', 'y'], statuses: ['confirmed'], showCancelled: true }, 'team')).toEqual({ showCancelled: 'true', locations: 'x,y', statuses: 'confirmed' })
    expect(chartQuery({ locations: ['y'], statuses: [], showCancelled: false }, 'team')).not.toEqual(chartQuery({ locations: ['x'], statuses: [], showCancelled: false }, 'team'))
    expect(chartQuery({ locations: [], statuses: [], showCancelled: false }, 'team')).toEqual({ showCancelled: 'false' })
  })
})

describe('bookings-chart registration (#2604)', () => {
  // covers: T5
  it('is an atomic CroutonBookingsLayoutChart that is Fit with no minHeight, a width floor and the 5 registered presets', async () => {
    const block = ((await import('../app/app.config')).default.croutonLayoutBlocks as any)['bookings-chart']
    expect(block).toMatchObject({
      id: 'bookings-chart',
      component: 'CroutonBookingsLayoutChart',
      kind: 'atomic',
      category: 'bookings',
      defaultConfig: { preset: 'bookings:by-date' },
    })
    // #5154: Fit (the widget draws at 300px) — only Fill blocks carry a minHeight.
    expect(block.sizing.height).toBe('hug')
    expect(block.minHeight).toBeUndefined()
    expect(block.minWidth).toBeGreaterThan(0)

    // The ids the charts plugin really registers (run it with a stub registry).
    const registered: string[] = []
    g.defineNuxtPlugin = (fn: () => void) => fn
    g.useCroutonChartRegistry = () => ({ registerChartPreset: (p: { id: string }) => registered.push(p.id) })
    ;(await import('../app/plugins/charts')).default()
    expect(registered).toHaveLength(5)

    const preset = block.configSchema.find((f: any) => f.name === 'preset')
    expect(preset.default).toBe('bookings:by-date')
    expect(preset.options.map((o: any) => o.value).sort()).toEqual([...registered].sort())
  })
})
