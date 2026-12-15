// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { localeFromRoute } from '../app/utils/route-locale'

// #4417 — the public page's language comes from the address's [locale] param,
// but only when it names a configured locale.
describe('localeFromRoute', () => {
  const codes = ['fr', 'nl', 'en']

  // covers: T2
  it('returns the code a configured [locale] param names', () => {
    expect(localeFromRoute({ team: 'acme', locale: 'nl' }, codes)).toBe('nl')
    expect(localeFromRoute({ team: 'acme', locale: 'fr', slug: ['a', 'b'] }, codes)).toBe('fr')
  })

  // covers: T2
  it('returns null when the param is not a configured code', () => {
    expect(localeFromRoute({ locale: 'about' }, codes)).toBeNull()
    expect(localeFromRoute({ locale: 'NL' }, codes)).toBeNull()
    expect(localeFromRoute({ locale: '' }, codes)).toBeNull()
  })

  // covers: T2
  it('returns null for a missing or non-string param', () => {
    expect(localeFromRoute({}, codes)).toBeNull()
    expect(localeFromRoute(undefined, codes)).toBeNull()
    expect(localeFromRoute({ locale: ['nl'] }, codes)).toBeNull()
  })

  // covers: T2
  it('does not depend on which languages an app has', () => {
    expect(localeFromRoute({ locale: 'es' }, ['es', 'it'])).toBe('es')
    expect(localeFromRoute({ locale: 'nl' }, ['es', 'it'])).toBeNull()
  })
})
