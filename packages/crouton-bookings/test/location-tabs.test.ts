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
  const t = (key: string, params?: Record<string, unknown>) => {
    const raw = filters[key.replace('bookings.filters.', '')] ?? key
    return raw.replace(/\{(\w+)\}/g, (_, k) => String(params?.[k] ?? ''))
  }
  const centrum: LocationData = { id: 'c1', title: 'Centrumplein' }
  const build = (over: Partial<Parameters<typeof locationMenuItems>[0]> = {}) => {
    const calls = { edit: [] as LocationData[], add: 0 }
    const groups = locationMenuItems({
      selected: null,
      title: l => l.title,
      t,
      manageTo: '/admin/velo/bookings/locations',
      onEdit: l => calls.edit.push(l),
      onAdd: () => { calls.add++ },
      ...over,
    })
    return { groups, items: groups.flat(), calls }
  }

  it('on "All" (selected null) only Add and Manage show', () => {
    expect(build().items.map(i => i.label)).toEqual(['Ajouter un Lieu', 'Gérer les lieux'])
  })

  it('with a selected location the first item names it and edits that object', () => {
    const { items, calls } = build({ selected: centrum })
    expect(items[0]!.label).toBe('Modifier Centrumplein')
    expect(items[0]!.icon).toBe('i-lucide-pencil')
    items[0]!.onSelect!()
    expect(calls.edit).toEqual([centrum])
    expect(calls.edit[0]).toBe(centrum)
  })

  it('the Add item calls onAdd', () => {
    const { items, calls } = build({ selected: centrum })
    const add = items.find(i => i.label === 'Ajouter un Lieu')!
    add.onSelect!()
    expect(calls.add).toBe(1)
    expect(calls.edit).toEqual([])
  })

  it('Manage links to manageTo in its own group, and is left out when manageTo is null', () => {
    const { groups } = build({ selected: centrum })
    expect(groups).toHaveLength(2)
    expect(groups[1]).toEqual([{ label: 'Gérer les lieux', icon: 'i-lucide-list', to: '/admin/velo/bookings/locations' }])
    const none = build({ selected: centrum, manageTo: null })
    expect(none.groups).toHaveLength(1)
    expect(none.items.map(i => i.label)).toEqual(['Modifier Centrumplein', 'Ajouter un Lieu'])
  })
})
