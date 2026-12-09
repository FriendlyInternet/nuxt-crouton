import { describe, expect, it } from 'vitest'
import { childrenLines } from '../app/utils/children-line'
import type { InboxCard } from '../app/utils/inbox-core'

// #5007 — the ticket list an epic's ready card shows (Children.vue renders it).

const card = (payload: Record<string, unknown> | null): InboxCard => ({
  id: 'c1', kind: 'review', state: 'waiting', askedAt: '2026-11-01T00:00:00Z', title: 'Epic #90: thing', ask: 'This epic is ready for main.',
  link: 'https://github.com/FriendlyInternet/nuxt-crouton/pull/42', payload, sourceType: 'pr', sourceNumber: 42
})
const items = (n: number) => Array.from({ length: n }, (_, k) => ({ number: 100 + k, title: `Ticket ${k}` }))

describe('childrenLines', () => {
  // covers: T5
  it('3 items → "3 tickets in this epic", 3 lines, no "more"', () => {
    expect(childrenLines(card({ children: { total: 3, items: items(3) } }))).toEqual({
      heading: '3 tickets in this epic',
      items: ['#100 Ticket 0', '#101 Ticket 1', '#102 Ticket 2'],
      more: null
    })
  })

  // covers: T5
  it('total 8 with 5 items → five lines and "and 3 more"', () => {
    const out = childrenLines(card({ children: { total: 8, items: items(5) } }))
    expect(out?.heading).toBe('8 tickets in this epic')
    expect(out?.items).toHaveLength(5)
    expect(out?.more).toBe('and 3 more')
  })

  // covers: T5
  it('1 item → "1 ticket in this epic"', () => {
    expect(childrenLines(card({ children: { total: 1, items: items(1) } }))?.heading).toBe('1 ticket in this epic')
  })

  // covers: T5
  it('no children (or an empty list) → null', () => {
    expect(childrenLines(card({}))).toBeNull()
    expect(childrenLines(card(null))).toBeNull()
    expect(childrenLines(card({ children: { total: 0, items: [] } }))).toBeNull()
  })
})
