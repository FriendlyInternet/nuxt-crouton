// @vitest-environment node
//
// The rule (#4421): a binder item page's tab title is the item's `title` role
// and its description the `description` role, else the `subtitle` role, else
// nothing (never the title) — all read through the locale-first lookup.
import { describe, it, expect } from 'vitest'
import { resolveItemSeo } from '../app/utils/item-seo'

// Stand-in for useT().tContent: page language first, then the base column.
const lookupIn = (locale: string) => (item: Record<string, any>, field: string) => {
  const translated = { ...item.translations?.[locale] }
  return translated[field] || item[field]
}

const nl = lookupIn('nl')

describe('resolveItemSeo', () => {
  // covers: T1
  it('prefers the description role over the subtitle role', () => {
    const item = { name: 'Bike', summary: 'Short', body: 'Long body' }
    expect(resolveItemSeo(item, { title: 'name', subtitle: 'summary', description: 'body' }, nl))
      .toEqual({ title: 'Bike', description: 'Long body' })
  })

  // covers: T1
  it('falls back to the subtitle when the description role is unset', () => {
    const item = { name: 'Bike', summary: 'Short' }
    expect(resolveItemSeo(item, { title: 'name', subtitle: 'summary' }, nl))
      .toEqual({ title: 'Bike', description: 'Short' })
  })

  // covers: T1
  it('falls back to the subtitle when the description value is empty', () => {
    const item = { name: 'Bike', summary: 'Short', body: '   ' }
    expect(resolveItemSeo(item, { title: 'name', subtitle: 'summary', description: 'body' }, nl))
      .toEqual({ title: 'Bike', description: 'Short' })
  })

  // covers: T1
  it('gives no description when both are empty — never copies the title', () => {
    const item = { name: 'Bike', summary: '', body: null }
    expect(resolveItemSeo(item, { title: 'name', subtitle: 'summary', description: 'body' }, nl))
      .toEqual({ title: 'Bike', description: null })
    expect(resolveItemSeo(item, { title: 'name' }, nl))
      .toEqual({ title: 'Bike', description: null })
  })

  // covers: T1
  it('gives a null title when the title is empty or unset', () => {
    expect(resolveItemSeo({ name: '' }, { title: 'name' }, nl).title).toBeNull()
    expect(resolveItemSeo({ name: 'Bike' }, {}, nl).title).toBeNull()
  })

  // covers: T1
  it('reads values only through the injected locale-first lookup', () => {
    const item = {
      title: 'Base title',
      description: 'Base description',
      translations: { nl: { title: 'NL titel', description: 'NL omschrijving' } }
    }
    const display = { title: 'title', subtitle: 'description' }
    expect(resolveItemSeo(item, display, nl))
      .toEqual({ title: 'NL titel', description: 'NL omschrijving' })
    expect(resolveItemSeo(item, display, lookupIn('en')))
      .toEqual({ title: 'Base title', description: 'Base description' })
    const calls: string[] = []
    resolveItemSeo(item, display, (_i, f) => { calls.push(f); return `x-${f}` })
    expect(calls).toEqual(['title', 'description'])
  })

  // covers: T1
  it('stringifies and trims values', () => {
    expect(resolveItemSeo({ n: 42, s: '  hi  ' }, { title: 'n', subtitle: 's' }, nl))
      .toEqual({ title: '42', description: 'hi' })
  })
})
