import { describe, it, expect } from 'vitest'
import {
  defaultPageFilters,
  countActivePageFilters,
  countPagesByValue,
  matchesPageFilters,
  type PageFilters,
  type PageVisibility
} from '../app/utils/page-filters'

// #4640 / #5211 — the pages list Filters button.
const pages = [
  { id: 'd', status: 'draft' },
  { id: 'p', status: 'published' },
  { id: 'a', status: 'archived' }
]
const visible = (f: PageFilters, list: any[] = pages) => list.filter(p => matchesPageFilters(p, f)).map(p => p.id)
const withStatus = (draft: boolean, published: boolean): PageFilters => ({ ...defaultPageFilters(), status: { draft, published } })
const VIS: PageVisibility[] = ['public', 'members', 'admin', 'scoped', 'hidden']

describe('page filters — Rule line', () => {
  // covers: T1
  it('default shows draft + published, never archived, with count 0', () => {
    const f = defaultPageFilters()
    expect(visible(f)).toEqual(['d', 'p'])
    expect(countActivePageFilters(f)).toBe(0)
  })

  // covers: T1
  it('default shows draft, published, hidden, scoped and untranslated pages, count 0', () => {
    const list = [
      { id: 'd', status: 'draft', visibility: 'public', translations: { en: { title: 'D' } } },
      { id: 'p', status: 'published', visibility: 'public', translations: { en: { title: 'P' } } },
      { id: 'h', status: 'published', visibility: 'hidden', translations: { en: { title: 'H' } } },
      { id: 's', status: 'published', visibility: 'scoped', translations: { fr: { title: 'S' } } },
      { id: 'n', status: 'published', visibility: 'members' }
    ]
    const f = defaultPageFilters()
    expect(visible(f, list)).toEqual(['d', 'p', 'h', 's', 'n'])
    expect(countActivePageFilters(f)).toBe(0)
  })

  // covers: T1
  it('archived stays out under every Draft/Published combination', () => {
    for (const draft of [true, false]) {
      for (const published of [true, false]) {
        expect(visible(withStatus(draft, published))).not.toContain('a')
      }
    }
  })

  // covers: T1
  it('an archived public page titled in the picked language never shows, for every status × visibility × language', () => {
    const archived = { status: 'archived', visibility: 'public', translations: { en: { title: 'A' }, fr: { title: 'A' } } }
    // status (2 bits) × visibility (5 bits) × language: every combination
    const combos = Array.from({ length: 128 }, (_, n) => n)
      .flatMap(n => ['all', 'en', 'fr'].map(language => ({ n, language })))
    const results = combos.map(({ n, language }) => {
      const f = withStatus(Boolean(n & 1), Boolean(n & 2))
      VIS.forEach((k, i) => { f.visibility[k] = Boolean(n & (4 << i)) })
      f.language = language
      return matchesPageFilters(archived, f)
    })
    expect(results).toHaveLength(384)
    expect(results.every(r => r === false)).toBe(true)
  })
})

describe('page filters — status group', () => {
  // covers: T1
  it('a page with no or an unknown status still shows', () => {
    const f = withStatus(false, false)
    expect(matchesPageFilters({ status: null }, f)).toBe(true)
    expect(matchesPageFilters({}, f)).toBe(true)
    expect(matchesPageFilters({ status: 'scheduled' }, f)).toBe(true)
  })

  // covers: T1
  it('Draft off hides drafts, keeps published, count 1', () => {
    const f = withStatus(false, true)
    expect(visible(f)).toEqual(['p'])
    expect(countActivePageFilters(f)).toBe(1)
  })

  // covers: T1
  it('Published off hides published, count 1', () => {
    const f = withStatus(true, false)
    expect(visible(f)).toEqual(['d'])
    expect(countActivePageFilters(f)).toBe(1)
  })

  // covers: T1
  it('both off counts as one changed group', () => {
    const f = withStatus(false, false)
    expect(visible(f)).toEqual([])
    expect(countActivePageFilters(f)).toBe(1)
  })
})

describe('page filters — visibility group', () => {
  const list = [
    { id: 'pub', status: 'published', visibility: 'public' },
    { id: 'hid', status: 'published', visibility: 'hidden' },
    { id: 'drh', status: 'draft', visibility: 'hidden' },
    { id: 'drp', status: 'draft', visibility: 'public' }
  ]

  // covers: T1
  it('untick Hidden hides hidden pages, count 1; also untick Draft gives count 2', () => {
    const f = defaultPageFilters()
    f.visibility.hidden = false
    expect(visible(f, list)).toEqual(['pub', 'drp'])
    expect(countActivePageFilters(f)).toBe(1)
    f.status.draft = false
    expect(visible(f, list)).toEqual(['pub'])
    expect(countActivePageFilters(f)).toBe(2)
  })

  // covers: T1
  it('several boxes unticked still count as one group', () => {
    const f = defaultPageFilters()
    f.visibility.public = false
    f.visibility.scoped = false
    expect(countActivePageFilters(f)).toBe(1)
  })

  // covers: T1
  it('an empty or unknown visibility counts as public', () => {
    const f = defaultPageFilters()
    f.visibility.public = false
    expect(matchesPageFilters({ status: 'published' }, f)).toBe(false)
    expect(matchesPageFilters({ status: 'published', visibility: '' }, f)).toBe(false)
    expect(matchesPageFilters({ status: 'published', visibility: null }, f)).toBe(false)
    expect(matchesPageFilters({ status: 'published', visibility: 'weird' }, f)).toBe(false)
    f.visibility.public = true
    f.visibility.hidden = false
    expect(matchesPageFilters({ status: 'published', visibility: 'weird' }, f)).toBe(true)
  })
})

describe('page filters — language group', () => {
  const list = [
    { id: 'en', status: 'published', visibility: 'public', translations: { en: { title: 'Hello' } } },
    { id: 'fr', status: 'published', visibility: 'public', translations: { fr: { title: 'Bonjour' } } },
    { id: 'frEmpty', status: 'published', visibility: 'public', translations: { fr: { title: '' } } },
    { id: 'none', status: 'published', visibility: 'public' }
  ]

  // covers: T1
  it('language fr drops an en-only page, keeps an fr page, count 1; plus visibility gives count 2', () => {
    const f = defaultPageFilters()
    f.language = 'fr'
    expect(visible(f, list)).toEqual(['fr'])
    expect(countActivePageFilters(f)).toBe(1)
    f.visibility.members = false
    expect(countActivePageFilters(f)).toBe(2)
  })

  // covers: T1
  it('all languages shows pages with no translations', () => {
    expect(visible(defaultPageFilters(), list)).toEqual(['en', 'fr', 'frEmpty', 'none'])
  })
})

describe('page filters — Clear all', () => {
  // covers: T1
  it('resetting to the default brings every group back with count 0', () => {
    let f = withStatus(false, true)
    f.visibility.hidden = false
    f.language = 'fr'
    expect(countActivePageFilters(f)).toBe(3)
    f = defaultPageFilters()
    expect(countActivePageFilters(f)).toBe(0)
    expect(visible(f)).toContain('d')
  })

  // covers: T1
  it('returns a fresh object each call', () => {
    const a = defaultPageFilters()
    a.status.draft = false
    a.visibility.hidden = false
    a.language = 'fr'
    expect(defaultPageFilters().status.draft).toBe(true)
    expect(defaultPageFilters().visibility.hidden).toBe(true)
    expect(defaultPageFilters().language).toBe('all')
    expect(defaultPageFilters()).not.toBe(defaultPageFilters())
  })
})

// #5242 — Rule: every count equals the number of non-archived pages with that value.
describe('countPagesByValue — Filters panel row counts', () => {
  // covers: T1
  it("kassa's two pages + an archived draft: published 2, public 1, scoped 1, archived never counted", () => {
    const counts = countPagesByValue([
      { status: 'published', visibility: 'public' }, // Welkom
      { status: 'published', visibility: 'scoped' }, // Vlaamse Kermis
      { status: 'archived', visibility: 'members' }
    ])
    expect(counts.status).toEqual({ draft: 0, published: 2 })
    expect(counts.visibility).toEqual({ public: 1, members: 0, admin: 0, scoped: 1, hidden: 0 })
  })

  // covers: T1
  it('empty or unknown visibility counts as public', () => {
    const counts = countPagesByValue([
      { status: 'draft', visibility: '' },
      { status: 'draft', visibility: null },
      { status: 'draft' },
      { status: 'draft', visibility: 'weird' }
    ])
    expect(counts.visibility.public).toBe(4)
    expect(counts.status.draft).toBe(4)
  })

  // covers: T1
  it('no pages gives all zeros', () => {
    expect(countPagesByValue([])).toEqual({
      status: { draft: 0, published: 0 },
      visibility: { public: 0, members: 0, admin: 0, scoped: 0, hidden: 0 }
    })
  })
})
