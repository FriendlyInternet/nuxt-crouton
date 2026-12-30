import { describe, expect, it } from 'vitest'
import { mapStrip, pickPill, stripEmptyLine } from '../app/utils/map-strip'
import type { InboxCard } from '../app/utils/inbox-core'

// #6002 — the map page's "Waits on you" strip: one pill per node with open questions, one per question
// not on the map, oldest first; what a tap on a pill does; the line when there are no pills.

const card = (id: string, o: Partial<InboxCard> = {}): InboxCard => ({
  id,
  kind: 'review',
  state: 'waiting',
  askedAt: '2026-12-01T00:00:00Z',
  title: `Card ${id}`,
  ask: 'ok?',
  link: `https://gh/${id}`,
  payload: null,
  sourceType: 'issue',
  sourceNumber: 900,
  ...o
})
const node = (id: string, number: number, cards: string[]) => ({ id, data: { number, title: `Node ${number}`, cards } })

describe('mapStrip', () => {
  it('two nodes with cards [a] and [b, c] → two pills, counts 1 and 2, keys n<number>, nodeId set', () => {
    const pills = mapStrip([node('10', 10, ['a']), node('11', 11, ['b', 'c'])], [card('a'), card('b'), card('c')])
    expect(pills.map(p => [p.key, p.count, p.nodeId, p.cardIds, p.number, p.title])).toEqual([
      ['n10', 1, '10', ['a'], 10, 'Node 10'],
      ['n11', 2, '11', ['b', 'c'], 11, 'Node 11']
    ])
  })

  it('a node whose cards are not in the inbox gets no pill', () => {
    expect(mapStrip([node('10', 10, ['gone'])], [])).toEqual([])
  })

  it('a card in no node\'s cards → one pill with nodeId null, key c<id>, its sourceNumber and title', () => {
    const pills = mapStrip([node('10', 10, [])], [card('x', { sourceNumber: 704, title: 'Parked question' })])
    expect(pills).toEqual([{ key: 'cx', number: 704, title: 'Parked question', count: 1, nodeId: null, cardIds: ['x'], askedAt: Date.parse('2026-12-01T00:00:00Z') }])
  })

  it('two loose cards on the same sourceNumber → two pills', () => {
    const pills = mapStrip([], [card('x', { sourceNumber: 704 }), card('y', { sourceNumber: 704 })])
    expect(pills.map(p => p.key)).toEqual(['cx', 'cy'])
  })

  it('order: an earlier loose card first; a two-card pill sorts by its older card; ties keep nodes before loose cards', () => {
    const inbox = [
      card('a', { askedAt: '2026-12-05T00:00:00Z' }),
      card('b', { askedAt: '2026-12-09T00:00:00Z' }),
      card('c', { askedAt: '2026-12-02T00:00:00Z' }),
      card('loose', { askedAt: '2026-12-01T00:00:00Z' }),
      card('tie', { askedAt: '2026-12-05T00:00:00Z' })
    ]
    const pills = mapStrip([node('10', 10, ['a']), node('11', 11, ['b', 'c'])], inbox)
    expect(pills.map(p => p.key)).toEqual(['cloose', 'n11', 'n10', 'ctie'])
  })

  it('an unreadable askedAt sorts last and does not throw', () => {
    const pills = mapStrip([node('10', 10, ['bad'])], [card('bad', { askedAt: 'not a date' }), card('ok')])
    expect(pills.map(p => p.key)).toEqual(['cok', 'n10'])
    expect(pills[1]!.askedAt).toBe(Infinity)
  })

  it('empty nodes and empty inbox → []; the inputs are not mutated', () => {
    expect(mapStrip([], [])).toEqual([])
    const nodes = [node('10', 10, ['b', 'a'])]
    const inbox = [card('a', { askedAt: '2026-12-09T00:00:00Z' }), card('b'), card('z', { askedAt: '2026-11-01T00:00:00Z' })]
    const snap = JSON.stringify([nodes, inbox])
    mapStrip(nodes, inbox)
    expect(JSON.stringify([nodes, inbox])).toBe(snap)
  })
})

describe('pickPill', () => {
  const pills = mapStrip([node('10', 10, ['a'])], [card('a'), card('x', { sourceNumber: 704 })])
  it('a node pill → show its number, looseId null', () => {
    expect(pickPill(pills, 'n10')).toEqual({ looseId: null, show: 10 })
  })
  it('a loose pill → looseId the card id, show null', () => {
    expect(pickPill(pills, 'cx')).toEqual({ looseId: 'x', show: null })
  })
  it('an unknown key → both null', () => {
    expect(pickPill(pills, 'n999')).toEqual({ looseId: null, show: null })
  })
})

describe('stripEmptyLine', () => {
  // #6028: the line follows the page's load state; after a failed or partial GitHub read it never says "nothing".
  const clear = { cards: [], loading: false, refreshing: false, loadError: null, syncError: null }
  it('pills → null, even with an error or a running read', () => {
    expect(stripEmptyLine(2, { ...clear, loadError: 'x', refreshing: true })).toBeNull()
  })
  it('loadError → the error (red), and it wins over loading on purpose', () => {
    expect(stripEmptyLine(0, { ...clear, loadError: 'Could not load cards.' })).toEqual({ text: 'Could not load cards.', error: true })
    expect(stripEmptyLine(0, { ...clear, loading: true, loadError: 'Could not load cards.' })).toEqual({ text: 'Could not load cards.', error: true })
  })
  it('loading and no cards → Loading…', () => {
    expect(stripEmptyLine(0, { ...clear, loading: true, refreshing: true })).toEqual({ text: 'Loading…', error: false })
  })
  it('refreshing and no cards → Checking GitHub…', () => {
    expect(stripEmptyLine(0, { ...clear, refreshing: true })).toEqual({ text: 'Checking GitHub…', error: false })
  })
  it('syncError and no cards → Could not check everything on GitHub. (not an error tone)', () => {
    expect(stripEmptyLine(0, { ...clear, syncError: 'Could not refresh from GitHub: 502' })).toEqual({ text: 'Could not check everything on GitHub.', error: false })
  })
  it('all clear and no cards → Nothing waits on you.', () => {
    expect(stripEmptyLine(0, clear)).toEqual({ text: 'Nothing waits on you.', error: false })
  })
})
