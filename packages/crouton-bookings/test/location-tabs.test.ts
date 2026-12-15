/**
 * #4471 — the location tab row ⇄ `filters.locations` mapping, and the one-or-none
 * toggle the map pin and the Locations block share.
 */
import { describe, it, expect } from 'vitest'
import { ALL_LOCATIONS, locationMenuItems, locationsFor, pickOne, tabValueFor } from '../app/utils/location-tabs'
import type { LocationData } from '../app/types/booking'
import fr from '../i18n/locales/fr.json'

describe('location tabs (#4471)', () => {
  // covers: T1
  it('filter → tab value: none is All (null), otherwise the first id', () => {
    expect(tabValueFor([])).toBeNull()
    expect(tabValueFor(['a'])).toBe('a')
    expect(tabValueFor(['a', 'b'])).toBe('a')
  })

  // covers: T1
  it('tab value → filter: All / null / undefined clear it, an id selects just that one', () => {
    expect(locationsFor(null)).toEqual([])
    expect(locationsFor(ALL_LOCATIONS)).toEqual([])
    expect(locationsFor(undefined)).toEqual([])
    expect(locationsFor('b')).toEqual(['b'])
  })

  // covers: T1
  it('pickOne: replaces, clears on the same one, never merges', () => {
    expect(pickOne([], 'a')).toEqual(['a'])
    expect(pickOne(['a'], 'b')).toEqual(['b'])
    expect(pickOne(['b'], 'b')).toEqual([])
    expect(pickOne(['a', 'b'], 'a')).toEqual(['a'])
  })
})

// #4832 — the location bar's "⋯" menu, with the real French strings
describe('location bar menu (#4832)', () => {
  const filters = (fr as any).bookings.filters as Record<string, string>
  const t = (key: string) => filters[key.replace('bookings.filters.', '')] ?? key
  const centrum: LocationData = { id: 'c1', title: 'Centrumplein', color: '#ff0000' }
  const haven: LocationData = { id: 'h1', title: 'Haven' }
  const build = (locations: LocationData[] = [centrum, haven]) => {
    const calls = { edit: [] as LocationData[], add: 0 }
    const groups = locationMenuItems({
      locations,
      title: l => l.title!,
      t,
      onEdit: l => calls.edit.push(l),
      onAdd: () => { calls.add++ },
    })
    return { groups, items: groups.flat(), calls }
  }

  it('one line per location in tab order with its colour dot, then Ajouter un Lieu in its own group', () => {
    const { groups } = build()
    expect(groups).toHaveLength(2)
    expect(groups[0]!.map(i => [i.label, i.dot, i.slot])).toEqual([['Centrumplein', '#ff0000', 'location'], ['Haven', '#3b82f6', 'location']])
    expect(groups[1]!.map(i => [i.label, i.icon, i.slot])).toEqual([['Ajouter un Lieu', 'i-lucide-plus', undefined]])
  })

  it('a location line edits that location; the Add line calls onAdd', () => {
    const { items, calls } = build()
    items[1]!.onSelect()
    expect(calls.edit).toEqual([haven])
    items[2]!.onSelect()
    expect(calls.add).toBe(1)
  })

  it('no edit or manage strings remain — with no locations only Add shows', () => {
    expect(build([]).items.map(i => i.label)).toEqual(['Ajouter un Lieu'])
    expect(build().items.some(i => /Modifier|Gérer/.test(i.label))).toBe(false)
  })
})
