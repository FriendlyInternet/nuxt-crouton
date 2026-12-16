/**
 * #4471 — the location tab row ⇄ `filters.locations` mapping, and the one-or-none
 * toggle the map pin and the Locations block share.
 */
import { describe, it, expect } from 'vitest'
import { ALL_LOCATIONS, fitTabs, locationMenuItems, locationsFor, pickOne, tabValueFor } from '../app/utils/location-tabs'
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

// #5256 phone round (owner, 16 Dec): « Tous · Centrumplein · Parkzijde · ● » — the third tab
// was cut to its dot. With `overflow: 'menu'` only WHOLE tabs show; the rest go in the ⋯ menu.
describe('fitTabs — whole tabs only, the rest into the ⋯ menu (#5256)', () => {
  // Tous (40) · Centrumplein (110) · Parkzijde (90) · Zuid (60): right edges 40, 150, 240, 300
  const values = ['all', 'c', 'p', 'z']
  const edges = [40, 150, 240, 300]
  const base = { values, edges, menuWidth: 28 }

  it('all tabs fit → all shown (and no ⋯ room is kept unless the ⋯ shows anyway)', () => {
    expect(fitTabs({ ...base, width: 300 })).toEqual(values)
    expect(fitTabs({ ...base, width: 310, alwaysMenu: true })).toEqual(['all', 'c', 'p'])
    expect(fitTabs({ ...base, width: 330, alwaysMenu: true })).toEqual(values)
  })

  it('too many → the leading tabs that fit beside the ⋯, never a part tab', () => {
    // 270 − 28 = 242 of room: Tous + Centrumplein + Parkzijde (240) fit, Zuid does not
    expect(fitTabs({ ...base, width: 270 })).toEqual(['all', 'c', 'p'])
    // the 390 px phone shape: room for 230 → Parkzijde (ends at 240) is not drawn half
    expect(fitTabs({ ...base, width: 258 })).toEqual(['all', 'c'])
  })

  it('the selected tab always stays in the row, taking the last place when it is further along', () => {
    expect(fitTabs({ ...base, width: 258, active: 'z' })).toEqual(['all', 'c', 'z'])
    expect(fitTabs({ ...base, width: 200, active: 'z' })).toEqual(['all', 'z'])
    expect(fitTabs({ ...base, width: 258, active: 'c' })).toEqual(['all', 'c'])
  })

  it('stops at the first tab that does not fit (row order kept, no gaps)', () => {
    // room 172: Tous (40) + Centrumplein (110) = 150; Parkzijde (90) does not fit, Zuid (60) would — still not shown
    expect(fitTabs({ ...base, width: 200 })).toEqual(['all', 'c'])
  })

  it('no tabs → nothing', () => {
    expect(fitTabs({ values: [], edges: [], width: 100, menuWidth: 28 })).toEqual([])
  })
})
