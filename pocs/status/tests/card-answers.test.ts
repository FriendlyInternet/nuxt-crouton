import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardSendFor, type CardList, type PostAnswer, type QuizSend, type VerdictSend } from '../app/utils/card-answers'
import type { InboxCard } from '../app/utils/inbox-core'

// The shared answer path (#5880): the caller owns the list; an answered card leaves it, a failed one stays.

const make = (id: string, kind: string, payload: Record<string, unknown> | null = null): InboxCard => ({
  id, kind, state: 'waiting', askedAt: '2026-12-01T10:00:00Z', title: `Card ${id}`, ask: 'Look',
  link: 'https://github.com/x/y/pull/1', payload, sourceType: 'pr', sourceNumber: 1
})
const QUIZ_PAYLOAD = { questions: [{ statement: 'One', choices: ['a', 'b', 'c'] }] }

function holder(cards: InboxCard[]) {
  let held = cards
  const list: CardList = { get: () => held, set: (next) => { held = next } }
  return { list, now: () => held }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('cardSendFor', () => {
  it('review: ok posts once with the card id and body, and the card leaves the list', async () => {
    const card = make('r1', 'review')
    const other = make('r2', 'review')
    const h = holder([card, other])
    const post = vi.fn<PostAnswer>(async () => ({}))
    const send = cardSendFor(card, h.list, post) as VerdictSend
    expect(await send('ok', '')).toEqual({ error: null })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('r1', { verdict: 'ok', note: '' })
    expect(h.now().map(c => c.id)).toEqual(['r2'])
  })

  it('review: a thrown 409 keeps the list and returns the server message', async () => {
    const card = make('r1', 'review')
    const h = holder([card])
    const post: PostAnswer = async () => { throw { statusCode: 409, data: { statusMessage: 'x' } } }
    const send = cardSendFor(card, h.list, post) as VerdictSend
    const res = await send('ok', '')
    expect(res.error).toBe('x')
    expect(h.now()).toEqual([card])
  })

  it('delivery: Works posts kind delivery, verdict works', async () => {
    const calls: { url: string, body: unknown }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string) })
      return new Response('{}', { status: 200 })
    }))
    const card = make('d1', 'delivery')
    const h = holder([card])
    const post = vi.fn<PostAnswer>()
    const send = cardSendFor(card, h.list, post) as VerdictSend
    expect(await send('ok', '')).toEqual({ error: null })
    expect(calls).toEqual([{ url: '/api/cards/d1/answer', body: { kind: 'delivery', verdict: 'works', note: '' } }])
    expect(post).not.toHaveBeenCalled()
    expect(h.now()).toEqual([])
  })

  it('delivery: Not ok with a note posts not-ok and the note; without a note nothing is sent', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string))
      return new Response('{}', { status: 200 })
    }))
    const card = make('d1', 'delivery')
    const h = holder([card])
    const send = cardSendFor(card, h.list, vi.fn<PostAnswer>()) as VerdictSend
    const empty = await send('not-ok', '')
    expect(empty.error).toBeTruthy()
    expect(bodies).toEqual([])
    expect(h.now()).toEqual([card])
    await send('not-ok', 'broken')
    expect(bodies).toEqual([{ kind: 'delivery', verdict: 'not-ok', note: 'broken' }])
  })

  it('quiz: success removes the card and returns no error', async () => {
    const card = make('q1', 'quiz', QUIZ_PAYLOAD)
    const h = holder([card])
    const post = vi.fn<PostAnswer>(async () => ({}))
    const send = cardSendFor(card, h.list, post) as QuizSend
    expect(await send('1B')).toEqual({ error: null })
    expect(post).toHaveBeenCalledWith('q1', { answer: '1B' })
    expect(h.now()).toEqual([])
  })

  it('quiz: a throw keeps the card and returns an error text', async () => {
    const card = make('q1', 'quiz', QUIZ_PAYLOAD)
    const h = holder([card])
    const send = cardSendFor(card, h.list, async () => { throw new Error('boom') }) as QuizSend
    const res = await send('1B')
    expect(res.error).toBe('boom')
    expect(h.now()).toEqual([card])
  })

  it('issue and placeholder cards have no sender', () => {
    const h = holder([])
    expect(cardSendFor(make('i1', 'issue'), h.list, vi.fn<PostAnswer>())).toBeUndefined()
    expect(cardSendFor(make('p1', 'quiz'), h.list, vi.fn<PostAnswer>())).toBeUndefined()
    expect(cardSendFor(make('p2', 'something-else'), h.list, vi.fn<PostAnswer>())).toBeUndefined()
  })
})
