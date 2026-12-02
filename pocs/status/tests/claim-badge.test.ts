import { describe, expect, it } from 'vitest'
import { CHAT_COLORS, NOBODY_BADGE, claimBadge } from '../app/utils/claim-badge'
import { COLORS } from '../../../scripts/lib/chat-color.mjs'

// #4019, #4687 — the text of the "run by" badge every card shows (Body.vue renders it).

describe('claimBadge', () => {
  // covers: T1
  it('B1: a colored claim shows its color, trimmed and lower-cased', () => {
    expect(claimBadge({ payload: { claim: { chat: 'c7f3a1', name: 'teal' } } })).toBe('run by: teal')
    expect(claimBadge({ payload: { claim: { chat: 'c7f3a1', name: ' Teal ' } } })).toBe('run by: teal')
  })
  // covers: T2
  it('B2: an old nickname or no name falls back to the chat id', () => {
    expect(claimBadge({ payload: { claim: { chat: 'c7f3a1', name: 'products' } } })).toBe('run by: c7f3a1')
    expect(claimBadge({ payload: { claim: { chat: 'c7f3a1' } } })).toBe('run by: c7f3a1')
  })
  // covers: T3
  it('B3: a claimed card with a chat id that is not 6 characters never says nobody', () => {
    expect(claimBadge({ payload: { claim: { chat: '9128a5f', name: 'products' } } })).toBe('run by: 9128a5f')
  })
  // covers: T4
  it('B4: no claim says nobody', () => {
    expect(claimBadge({ payload: {} })).toBe(NOBODY_BADGE)
    expect(claimBadge({ payload: null })).toBe(NOBODY_BADGE)
    expect(claimBadge({})).toBe(NOBODY_BADGE)
    const quiz = { kind: 'quiz', sourceType: 'issue', payload: {} } as unknown as Parameters<typeof claimBadge>[0]
    expect(claimBadge(quiz)).toBe(NOBODY_BADGE)
    expect(NOBODY_BADGE).toBe('run by: nobody')
  })
  // covers: T5
  it('B5: CHAT_COLORS matches COLORS in scripts/lib/chat-color.mjs', () => {
    expect([...CHAT_COLORS]).toEqual(COLORS)
  })
})
