import { describe, it, expect } from 'vitest'

import { buildTranslationRows, filterByCategory, rowDisplayText, translationCategories } from '../uiTranslationRows'
import type { TranslationDbItem } from '../uiTranslationRows'

const systemValuesFor = (key: string) => ({ en: `EN ${key}`, fr: `FR ${key}` })

const override: TranslationDbItem = {
  keyPath: 'common.save',
  category: 'common',
  namespace: 'ui',
  systemValues: { en: 'Save' },
  systemId: 'sys-1',
  isOverrideable: true,
  teamValues: { en: 'Store' },
  hasOverride: true,
  overrideId: 'ov-1',
  overrideDescription: null,
  overrideUpdatedAt: null
}

const dbOnly: TranslationDbItem = {
  ...override,
  keyPath: 'custom.thing',
  category: 'custom',
  overrideId: 'ov-2',
  teamValues: { en: 'Thing' }
}

// covers: T1
describe('buildTranslationRows', () => {
  it('turns a language-file-only key into a system row', () => {
    const [row] = buildTranslationRows(['bookings.title'], [], systemValuesFor)
    expect(row).toMatchObject({
      id: 'bookings.title',
      keyPath: 'bookings.title',
      category: 'bookings',
      namespace: 'ui',
      hasOverride: false,
      overrideId: null,
      teamValues: null,
      systemValues: { en: 'EN bookings.title', fr: 'FR bookings.title' }
    })
  })

  it('keeps the database row for a key that has one, with id = keyPath', () => {
    const rows = buildTranslationRows(['bookings.title', 'common.save'], [override], systemValuesFor)
    expect(rows[1]).toMatchObject({ id: 'common.save', hasOverride: true, overrideId: 'ov-1', teamValues: { en: 'Store' } })
  })

  // covers: T5 (#5051)
  it('fills an override row with empty systemValues from the language files', () => {
    const item: TranslationDbItem = {
      ...override,
      keyPath: 'table.search',
      category: 'table',
      systemValues: {},
      systemId: null,
      teamValues: { nl: 'Vinden' }
    }
    const [row] = buildTranslationRows(['table.search'], [item], systemValuesFor)
    expect(row).toMatchObject({
      id: 'table.search',
      systemValues: systemValuesFor('table.search'),
      teamValues: { nl: 'Vinden' },
      hasOverride: true
    })
  })

  it('appends database-only rows after the language-file keys', () => {
    const rows = buildTranslationRows(['bookings.title', 'common.save'], [dbOnly, override], systemValuesFor)
    expect(rows.map(r => r.keyPath)).toEqual(['bookings.title', 'common.save', 'custom.thing'])
    expect(rows[2]!.id).toBe('custom.thing')
  })

  it('gives only language-file rows when dbItems is null', () => {
    const rows = buildTranslationRows(['a.one', 'b.two'], null, systemValuesFor)
    expect(rows.map(r => r.keyPath)).toEqual(['a.one', 'b.two'])
    expect(rows.every(r => !r.hasOverride)).toBe(true)
  })

  it('uses "custom" as category for a key without a first segment', () => {
    const [row] = buildTranslationRows([''], undefined, () => ({}))
    expect(row!.category).toBe('custom')
  })

  it('gives every row a unique id', () => {
    const rows = buildTranslationRows(['bookings.title', 'common.save', 'common.cancel'], [override, dbOnly], systemValuesFor)
    expect(new Set(rows.map(r => r.id)).size).toBe(rows.length)
  })
})

// covers: T2
describe('translationCategories / filterByCategory', () => {
  const rows = buildTranslationRows(['common.save', 'bookings.title', 'common.cancel', 'admin.x'], [], systemValuesFor)

  it('returns unique categories in first-seen order', () => {
    expect(translationCategories(rows)).toEqual(['common', 'bookings', 'admin'])
  })

  it('returns every row for an empty category', () => {
    expect(filterByCategory(rows, undefined)).toHaveLength(4)
    expect(filterByCategory(rows, '')).toHaveLength(4)
  })

  it('returns only the rows of the chosen category', () => {
    expect(filterByCategory(rows, 'common').map(r => r.keyPath)).toEqual(['common.save', 'common.cancel'])
  })
})

// The text under the key on the phone card (#4641)
describe('rowDisplayText', () => {
  const system = { hasOverride: false, teamValues: null, systemValues: { en: 'Save', nl: 'Opslaan' } }

  it('shows the system value in the chosen language', () => {
    expect(rowDisplayText(system, 'nl')).toBe('Opslaan')
  })

  it('falls back to English when the language has no value', () => {
    expect(rowDisplayText(system, 'fr')).toBe('Save')
    expect(rowDisplayText(system)).toBe('Save')
  })

  it('shows the team override when there is one for that language', () => {
    expect(rowDisplayText(override, 'en')).toBe('Store')
  })

  it('uses the system value for a language the override does not cover', () => {
    const partial = { hasOverride: true, teamValues: { en: 'Store' }, systemValues: { en: 'Save', nl: 'Opslaan' } }
    expect(rowDisplayText(partial, 'nl')).toBe('Opslaan')
  })

  it('returns an empty string when nothing is set', () => {
    expect(rowDisplayText({ hasOverride: false, teamValues: null, systemValues: {} }, 'en')).toBe('')
  })
})
