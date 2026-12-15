import { describe, it, expect } from 'vitest'
import {
  defaultPageFilters,
  countActivePageFilters,
  matchesPageFilters,
  type PageFilters
} from '../app/utils/page-filters'

// #4640 — the pages list Filters button.
const pages = [
  { id: 'd', status: 'draft' },
  { id: 'p', status: 'published' },
  { id: 'a', status: 'archived' }
]
const visible = (f: PageFilters) => pages.filter(p => matchesPageFilters(p, f)).map(p => p.id)
const withStatus = (draft: boolean, published: boolean): PageFilters => ({ status: { draft, published } })

describe('page filters — Rule line (T1)', () => {
  // covers: T1
  it('default shows draft + published, never archived, with count 0', () => {
    const f = defaultPageFilters()
    expect(visible(f)).toEqual(['d', 'p'])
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
})

describe('page filters — status group (T2)', () => {
  // covers: T1
  it('a page with no or an unknown status still shows', () => {
    const f = withStatus(false, false)
    expect(matchesPageFilters({ status: null }, f)).toBe(true)
    expect(matchesPageFilters({}, f)).toBe(true)
    expect(matchesPageFilters({ status: 'scheduled' }, f)).toBe(true)
  })

  // covers: T2
  it('Draft off hides drafts, keeps published, count 1', () => {
    const f = withStatus(false, true)
    expect(visible(f)).toEqual(['p'])
    expect(countActivePageFilters(f)).toBe(1)
  })

  // covers: T2
  it('Published off hides published, count 1', () => {
    const f = withStatus(true, false)
    expect(visible(f)).toEqual(['d'])
    expect(countActivePageFilters(f)).toBe(1)
  })

  // covers: T2
  it('both off counts as one changed group', () => {
    const f = withStatus(false, false)
    expect(visible(f)).toEqual([])
    expect(countActivePageFilters(f)).toBe(1)
  })
})

describe('page filters — Clear all (T3)', () => {
  // covers: T3
  it('resetting to the default brings drafts back with count 0', () => {
    let f = withStatus(false, true)
    expect(countActivePageFilters(f)).toBe(1)
    f = defaultPageFilters()
    expect(countActivePageFilters(f)).toBe(0)
    expect(visible(f)).toContain('d')
  })

  // covers: T3
  it('returns a fresh object each call', () => {
    const a = defaultPageFilters()
    a.status.draft = false
    expect(defaultPageFilters().status.draft).toBe(true)
    expect(defaultPageFilters()).not.toBe(defaultPageFilters())
  })
})
