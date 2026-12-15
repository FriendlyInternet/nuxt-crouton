// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// #4422 — the public layout's skip link reads `pages.nav.skipToContent`; every
// shipped language needs its own text, or a French/Dutch visitor hears English.
const load = (loc: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../i18n/locales/${loc}.json`, import.meta.url)), 'utf8'))

describe('pages.nav.skipToContent', () => {
  // covers: T1
  it('exists in en/fr/nl with three different, non-empty texts', () => {
    const texts = ['en', 'fr', 'nl'].map(loc => load(loc)?.pages?.nav?.skipToContent)
    for (const text of texts) {
      expect(typeof text).toBe('string')
      expect((text as string).trim().length).toBeGreaterThan(0)
    }
    expect(new Set(texts).size).toBe(3)
  })

  // covers: T1
  it('is the label the public layout renders on its skip link', () => {
    const layout = readFileSync(fileURLToPath(new URL('../app/layouts/public.vue', import.meta.url)), 'utf8')
    expect(layout).toContain('href="#main-content"')
    expect(layout).toContain(`t('pages.nav.skipToContent')`)
    expect(layout).toMatch(/<main[^>]*id="main-content"[^>]*tabindex="-1"/)
  })
})
