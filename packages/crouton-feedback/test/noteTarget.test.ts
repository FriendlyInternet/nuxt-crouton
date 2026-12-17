import { describe, it, expect } from 'vitest'
import { DEFAULT_NOTE_TARGET, NOTE_TARGET_ITEMS, noteTargetHint, targetToSend } from '../src/runtime/overlay/noteTarget'

// covers: T1 (#5433) — the This PR / New ticket choice: default, items, hint, what is sent.
describe('noteTarget', () => {
  it('sends the choice only when the preview flag is exactly true', () => {
    expect(targetToSend(true, 'issue')).toBe('issue')
    expect(targetToSend(true, 'pr')).toBe('pr')
    expect(targetToSend(false, 'issue')).toBeUndefined()
    expect(targetToSend(undefined, 'issue')).toBeUndefined()
    expect(targetToSend('true', 'issue')).toBeUndefined()
  })

  it('opens on This PR', () => {
    expect(DEFAULT_NOTE_TARGET).toBe('pr')
  })

  it('lists This PR then New ticket', () => {
    expect(NOTE_TARGET_ITEMS).toEqual([
      { label: 'This PR', value: 'pr' },
      { label: 'New ticket', value: 'issue' }
    ])
  })

  it('hints the agreed lines, with no # in either', () => {
    expect(noteTargetHint('pr')).toBe('Comment on this PR — its builder acts on it')
    expect(noteTargetHint('issue')).toBe('New issue — this PR is left alone')
    expect(noteTargetHint('pr')).not.toContain('#')
    expect(noteTargetHint('issue')).not.toContain('#')
  })
})
