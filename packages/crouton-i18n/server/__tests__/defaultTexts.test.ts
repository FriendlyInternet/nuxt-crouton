/**
 * #5085 — `loadDefaultTexts(event, locale)`: the merged locale-file texts for one
 * language, over `@nuxtjs/i18n`'s (internal) `event.context.nuxtI18n.loadMessages`,
 * plus the 10.6.x version guard that fails CI on any `@nuxtjs/i18n` upgrade.
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import type { H3Event } from 'h3'
import { checkI18nVersion, flattenTexts, loadDefaultTexts } from '../utils/defaultTexts'

const eventWith = (context: Record<string, unknown>) => ({ context }) as unknown as H3Event

describe('loadDefaultTexts', () => {
  // covers: T1 (a)
  it('(a) returns flat texts for that one language only, ignoring the fallback language', async () => {
    const event = eventWith({
      nuxtI18n: {
        loadMessages: async () => ({
          en: { table: { search: 'Search' } },
          nl: { table: { search: 'Zoeken' }, common: { search: 'Zoeken' } }
        })
      }
    })
    expect(await loadDefaultTexts(event, 'nl')).toEqual({ 'table.search': 'Zoeken', 'common.search': 'Zoeken' })
  })

  // covers: T1 (#6155)
  it('runs loadMessages on its own object (a this-using loader like @nuxtjs/i18n 10.6)', async () => {
    const nuxtI18n = {
      localeConfigs: { nl: { fallbacks: ['en'] } } as Record<string, { fallbacks: string[] }>,
      async loadMessages(this: { localeConfigs: Record<string, { fallbacks: string[] }> }, locale: string) {
        const result: Record<string, unknown> = { [locale]: { table: { search: 'Zoeken' } } }
        for (const fallback of this.localeConfigs[locale]!.fallbacks) result[fallback] = { table: { search: 'Search' } }
        return result
      }
    }
    expect(await loadDefaultTexts(eventWith({ nuxtI18n }), 'nl')).toEqual({ 'table.search': 'Zoeken' })
  })

  // covers: T1 (a)
  it('(a) already-flat messages (flatJson) come back unchanged; non-string leaves are dropped', () => {
    expect(flattenTexts({ 'table.search': 'Zoeken', 'a.b': 'c' })).toEqual({ 'table.search': 'Zoeken', 'a.b': 'c' })
    expect(flattenTexts({ a: { n: 3, list: ['x'], ok: 'y' } })).toEqual({ 'a.ok': 'y' })
  })

  // covers: T1 (b)
  it('(b) throws naming @nuxtjs/i18n when the context is missing', async () => {
    await expect(loadDefaultTexts(eventWith({}), 'nl')).rejects.toThrow('@nuxtjs/i18n')
    await expect(loadDefaultTexts(eventWith({ nuxtI18n: {} }), 'nl')).rejects.toThrow('@nuxtjs/i18n')
  })

  // covers: T1 (b)
  it('(b) throws naming @nuxtjs/i18n when loadMessages returns no nl object', async () => {
    await expect(loadDefaultTexts(eventWith({ nuxtI18n: { loadMessages: async () => ({ en: { a: 'b' } }) } }), 'nl')).rejects.toThrow('@nuxtjs/i18n')
    await expect(loadDefaultTexts(eventWith({ nuxtI18n: { loadMessages: async () => ({ nl: 'flat string' }) } }), 'nl')).rejects.toThrow('@nuxtjs/i18n')
    await expect(loadDefaultTexts(eventWith({ nuxtI18n: { loadMessages: async () => null } }), 'nl')).rejects.toThrow('@nuxtjs/i18n')
  })
})

describe('the @nuxtjs/i18n version guard', () => {
  // covers: T1 (h)
  it('(h) passes on 10.6.x and fails with the re-check message on any other version', () => {
    expect(checkI18nVersion('10.6.0')).toBeNull()
    expect(checkI18nVersion('10.6.12')).toBeNull()
    for (const v of ['10.7.0', '11.0.0', '10.5.9']) {
      expect(checkI18nVersion(v)).toContain(`@nuxtjs/i18n is ${v}, not 10.6.x`)
      expect(checkI18nVersion(v)).toContain('re-check `loadMessages`\' return shape')
    }
  })

  // covers: T1 (h)
  it('(h) the installed @nuxtjs/i18n is 10.6.x (fails CI on upgrade until re-checked)', () => {
    const { version } = createRequire(import.meta.url)('@nuxtjs/i18n/package.json') as { version: string }
    expect(checkI18nVersion(version)).toBeNull()
  })
})
