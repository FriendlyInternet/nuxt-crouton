/**
 * #4449 — binder groups headed by the referenced item's title in the page language,
 * ordered by its `order`, with the id / field value as fallback.
 */
import { describe, it, expect } from 'vitest'
import { binderListParams, binderShowsItem, buildBinderGroups, listOf, refItemLabel } from '../app/utils/binder-groups'

// #4426 — the one rule every place uses to decide whether a binder shows an item
describe('binderShowsItem (#4426, T1)', () => {
  const item = { id: 'a1', topic: 'n', tags: ['n'] }

  it('no filter → true', () => {
    expect(binderShowsItem({ collection: 'articles' }, item)).toBe(true)
    expect(binderShowsItem({ filter: null }, item)).toBe(true)
    expect(binderShowsItem(null, item)).toBe(true)
    expect(binderShowsItem(undefined, item)).toBe(true)
  })

  it('matching → true', () => {
    expect(binderShowsItem({ filter: { field: 'topic', value: 'n' } }, item)).toBe(true)
  })

  it('not matching → false', () => {
    expect(binderShowsItem({ filter: { field: 'topic', value: 'c' } }, item)).toBe(false)
  })

  it('half-filled filter → false', () => {
    expect(binderShowsItem({ filter: { field: 'topic' } }, item)).toBe(false)
    expect(binderShowsItem({ filter: { value: 'n' } }, item)).toBe(false)
    expect(binderShowsItem({ filter: {} }, item)).toBe(false)
    expect(binderShowsItem({ filter: { field: '', value: '' } }, item)).toBe(false)
    expect(binderShowsItem({ filter: 'topic' }, item)).toBe(false)
  })

  it('a field holding a list → false', () => {
    expect(binderShowsItem({ filter: { field: 'tags', value: 'n' } }, item)).toBe(false)
  })

  it('unknown field → false', () => {
    expect(binderShowsItem({ filter: { field: 'series', value: 'n' } }, item)).toBe(false)
  })
})

const topics = {
  data: [
    { id: 'n', title: 'Nature', translations: { fr: { title: 'Nature' } } },
    { id: 'c', title: 'Cities', translations: { fr: { title: 'Villes' } } },
  ],
}
const articles = [
  { id: 'a1', topic: 'n' },
  { id: 'a2', topic: 'c' },
  { id: 'a3', topic: 'n' },
]

describe('buildBinderGroups — labels (T2)', () => {
  it('uses the French translation on a fr page, in article order', () => {
    const groups = buildBinderGroups({ items: articles, groupBy: 'topic', refList: topics, locale: 'fr' })
    expect(groups.map(g => g.label)).toEqual(['Nature', 'Villes'])
    expect(groups[0].items.map(i => i.id)).toEqual(['a1', 'a3'])
  })

  it('falls back to the base title on an en page with no en translation', () => {
    const groups = buildBinderGroups({ items: articles, groupBy: 'topic', refList: topics, locale: 'en' })
    expect(groups.map(g => g.label)).toEqual(['Nature', 'Cities'])
  })
})

describe('buildBinderGroups — ordering (T3)', () => {
  it('orders groups by the referenced item order; unknown keys go last with the id', () => {
    const refList = [{ id: 'A', title: 'A', order: 2 }, { id: 'B', title: 'B', order: 1 }]
    const items = [{ id: '1', cat: 'A' }, { id: '2', cat: 'zz' }, { id: '3', cat: 'B' }]
    const groups = buildBinderGroups({ items, groupBy: 'cat', refList, locale: 'en' })
    expect(groups.map(g => g.key)).toEqual(['B', 'A', 'zz'])
    expect(groups[2].label).toBe('zz')
  })
})

describe('buildBinderGroups — fallbacks (T4)', () => {
  it('labels are the ids, in article order, with no referenced list', () => {
    for (const refList of [null, []]) {
      const groups = buildBinderGroups({ items: articles, groupBy: 'topic', refList, locale: 'fr' })
      expect(groups.map(g => g.label)).toEqual(['n', 'c'])
    }
  })

  it('a plain field groups by its values', () => {
    const items = [{ status: 'draft' }, { status: 'live' }, { status: 'draft' }]
    const groups = buildBinderGroups({ items, groupBy: 'status', locale: 'en' })
    expect(groups.map(g => g.label)).toEqual(['draft', 'live'])
    expect(groups[0].items).toHaveLength(2)
  })

  it('returns no groups without groupBy or items', () => {
    expect(buildBinderGroups({ items: articles, groupBy: null, refList: topics, locale: 'fr' })).toEqual([])
    expect(buildBinderGroups({ items: [], groupBy: 'topic', refList: topics, locale: 'fr' })).toEqual([])
  })

  it('listOf reads {data}, {items} and a bare array', () => {
    expect(listOf({ data: [1] })).toEqual([1])
    expect(listOf({ items: [2] })).toEqual([2])
    expect(listOf([3])).toEqual([3])
    expect(listOf(null)).toEqual([])
    expect(listOf({ meta: {} })).toEqual([])
  })

  it('refItemLabel falls through title → name → id', () => {
    expect(refItemLabel({ id: 'x', name: 'Nom', translations: { fr: { name: 'Nom fr' } } }, 'fr')).toBe('Nom fr')
    expect(refItemLabel({ id: 'x', name: 'Name' }, 'fr')).toBe('Name')
    expect(refItemLabel({ id: 'x' }, 'fr')).toBe('x')
  })
})

// The binder page and the menu send the same list params, so they list in one order.
describe('binderListParams (#4450)', () => {
  // covers: T6
  it('gives sort only when sortField is set, and order (default asc)', () => {
    expect(binderListParams({ sortField: 'position' })).toEqual({ sort: 'position', order: 'asc' })
    expect(binderListParams({ sortField: 'title', sortOrder: 'desc' })).toEqual({ sort: 'title', order: 'desc' })
    expect(binderListParams({})).toEqual({ order: 'asc' })
    expect(binderListParams(null)).toEqual({ order: 'asc' })
  })
})
