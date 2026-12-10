import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

// velo's own i18n.locales wins the layer merge (@nuxtjs/i18n keeps the first
// layer's `language`), and <html lang> is built from `language` — so a missing
// `language` makes every page say the default locale (#4857).
describe('velo i18n.locales', () => {
  // covers: T1
  it('gives every locale its language, keeps its file, and keeps langDir', async () => {
    vi.stubGlobal('defineNuxtConfig', (c: unknown) => c)
    const config = (await import('../nuxt.config')).default as {
      i18n: { locales: Array<{ code: string, language?: string, file?: string }>, langDir: string }
    }
    const { locales, langDir } = config.i18n

    expect(langDir).toBe('../i18n/locales')
    expect(locales.map(l => l.code).sort()).toEqual(['en', 'fr', 'nl'])
    for (const l of locales) {
      expect(l.language, `locale ${l.code}`).toBe(l.code)
      expect(l.file, `locale ${l.code}`).toBe(`${l.code}.json`)
      const path = fileURLToPath(new URL(`../i18n/locales/${l.file}`, import.meta.url))
      expect(existsSync(path), path).toBe(true)
    }
    vi.unstubAllGlobals()
  })
})
