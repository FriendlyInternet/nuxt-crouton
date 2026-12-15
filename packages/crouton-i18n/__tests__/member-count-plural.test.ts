/**
 * Rule (#4836): the Leden bar reads "1 lid" / "2 leden", never "1 lid/leden".
 * `useT` passes `{ count }` to vue-i18n's `t`, which picks the plural form from
 * the named `count` — so the locale string itself must carry both forms.
 * Loads the real locale files into the real vue-i18n.
 */
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import en from '../locales/en.json'
import nl from '../locales/nl.json'
import fr from '../locales/fr.json'

const i18n = createI18n({
  legacy: false,
  locale: 'nl',
  fallbackLocale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en, nl, fr } as any
})

function memberCount(locale: 'en' | 'nl' | 'fr', count: number): string {
  i18n.global.locale.value = locale
  return i18n.global.t('teams.memberCount', { count })
}

describe('teams.memberCount plural (#4836)', () => {
  // covers: T5
  it('nl: 1 lid / 2 leden', () => {
    expect(memberCount('nl', 1)).toBe('1 lid')
    expect(memberCount('nl', 2)).toBe('2 leden')
  })

  // covers: T5
  it('en: 1 member / 2 members', () => {
    expect(memberCount('en', 1)).toBe('1 member')
    expect(memberCount('en', 2)).toBe('2 members')
  })

  // covers: T5
  it('fr: 1 membre / 2 membres', () => {
    expect(memberCount('fr', 1)).toBe('1 membre')
    expect(memberCount('fr', 2)).toBe('2 membres')
  })
})
