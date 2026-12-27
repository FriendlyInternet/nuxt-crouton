import { describe, expect, it } from 'vitest'
import { closesAfterAnswer, openCards, openNode, tapLine } from '../app/utils/map-open'
import type { InboxCard } from '../app/utils/inbox-core'

// #5895 — the Map tab's opened card: which questions a tapped node shows, which node stays open
// after a re-read, when the panel closes after an answer, and what the line under the buttons says.

const card = (id: string, kind = 'review', o: Partial<InboxCard> = {}): InboxCard => ({
  id,
  kind,
  state: 'waiting',
  askedAt: '2026-12-01T00:00:00Z',
  title: `Card ${id}`,
  ask: 'ok?',
  link: `https://gh/${id}`,
  payload: null,
  sourceType: 'pr',
  sourceNumber: 12,
  ...o
})
const QUIZ = { questions: [{ statement: 'Is it blue?', choices: ['yes', 'no', 'maybe'] }] }

describe('map-open', () => {
  it('openCards: keeps the order of node.cards, leaves out unknown ids, empty for no cards', () => {
    const list = [card('a'), card('b'), card('c')]
    expect(openCards({ cards: ['b', 'a'] }, list).map(c => c.id)).toEqual(['b', 'a'])
    expect(openCards({ cards: ['b', 'zz', 'a'] }, list).map(c => c.id)).toEqual(['b', 'a'])
    expect(openCards({ cards: [] }, list)).toEqual([])
  })

  it('openNode: finds the id among new objects after a re-read; null when gone or nothing open', () => {
    const before = [{ id: '1', v: 1 }, { id: '2', v: 1 }]
    const after = [{ id: '2', v: 2 }, { id: '3', v: 2 }]
    expect(openNode('2', before)).toBe(before[1])
    expect(openNode('2', after)).toBe(after[0])
    expect(openNode('1', after)).toBeNull()
    expect(openNode(null, after)).toBeNull()
  })

  it('closesAfterAnswer: true only when the last shown card is gone', () => {
    const a = card('a')
    const b = card('b')
    expect(closesAfterAnswer({ cards: ['a'] }, [a], [])).toBe(true)
    expect(closesAfterAnswer({ cards: ['a', 'b'] }, [a, b], [b])).toBe(false)
    expect(closesAfterAnswer({ cards: [] }, [a], [])).toBe(false)
    expect(closesAfterAnswer({ cards: ['a'] }, [], [])).toBe(false) // still loading
  })

  it('tapLine: names what a tap posts per view; null for issue and placeholder', () => {
    const review = tapLine(card('r', 'review', { sourceType: 'pr', sourceNumber: 12 }))
    expect(review).toContain('#12')
    expect(review).toContain('“ok”')
    expect(review).toContain('“not ok:”')
    const edit = tapLine(card('e', 'review', { payload: { editUrl: 'https://x' }, sourceNumber: 13 }))
    expect(edit).toContain('#13')
    const delivery = tapLine(card('d', 'delivery', { sourceType: 'issue', sourceNumber: 700 }))
    expect(delivery).toContain('“ok” on epic #700')
    expect(tapLine(card('q', 'quiz', { payload: QUIZ, sourceNumber: 44 }))).toContain('#44')
    expect(tapLine(card('i', 'issue'))).toBeNull()
    expect(tapLine(card('p', 'quiz'))).toBeNull() // a quiz without readable questions is a placeholder
  })
})
