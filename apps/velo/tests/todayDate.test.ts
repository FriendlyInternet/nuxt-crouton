import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { formatTodayDate } from '../app/utils/todayDate'

// The 'today-date' layout block (#5724): the date text, its registry entry and
// its label in every velo language.
describe('today-date block', () => {
  // covers: T1
  it('writes the date out in full for en, fr and nl', () => {
    // Noon local time keeps the date clear of timezone edges.
    const date = new Date(2026, 11, 25, 12)
    expect(formatTodayDate(date, 'en')).toBe('Friday, December 25, 2026')
    expect(formatTodayDate(date, 'fr')).toBe('vendredi 25 décembre 2026')
    expect(formatTodayDate(date, 'nl')).toBe('vrijdag 25 december 2026')
  })

  // covers: T2
  it('is registered in velo app config as today-date, backed by an existing global component', async () => {
    vi.stubGlobal('defineAppConfig', (c: unknown) => c)
    const config = (await import('../app/app.config')).default as {
      croutonLayoutBlocks?: Record<string, {
        id: string
        name: string
        description: string
        icon: string
        component: string
        kind: string
        minWidth: number
      }>
    }
    vi.unstubAllGlobals()

    const block = config.croutonLayoutBlocks?.['today-date']
    expect(block).toBeDefined()
    expect(block!.id).toBe('today-date')
    expect(block!.component).toBe('VeloTodayDate')
    expect(block!.kind).toBe('atomic')
    expect(typeof block!.minWidth).toBe('number')
    expect(block!.minWidth).toBeGreaterThan(0)
    for (const key of ['name', 'description', 'icon'] as const) {
      expect(typeof block![key], key).toBe('string')
      expect(block![key].length, key).toBeGreaterThan(0)
    }

    const component = fileURLToPath(new URL('../app/components/VeloTodayDate.global.vue', import.meta.url))
    expect(existsSync(component), component).toBe(true)
  })

  // covers: T3
  it('has a todayDate.label text in every velo language', () => {
    for (const code of ['en', 'fr', 'nl']) {
      const path = fileURLToPath(new URL(`../i18n/locales/${code}.json`, import.meta.url))
      const messages = JSON.parse(readFileSync(path, 'utf8')) as { todayDate?: { label?: unknown } }
      const label = messages.todayDate?.label
      expect(typeof label, code).toBe('string')
      expect((label as string).length, code).toBeGreaterThan(0)
    }
  })
})
