import { describe, it, expect } from 'vitest'
import { applyLoginPrefill } from '../../app/utils/loginPrefill'

describe('applyLoginPrefill (#4615)', () => {
  it('T1: email + password prefill fills both and ticks remember me', () => {
    const state: Record<string, unknown> = { email: '', password: '', rememberMe: false }
    applyLoginPrefill(state, { email: 'review@example.com', password: 'secret' })
    expect(state).toEqual({ email: 'review@example.com', password: 'secret', rememberMe: true })
  })

  it('T2: email-only prefill (invitation shape) leaves remember me alone', () => {
    const state: Record<string, unknown> = { email: '', password: '', rememberMe: false }
    applyLoginPrefill(state, { email: 'invitee@example.com' })
    expect(state.email).toBe('invitee@example.com')
    expect(state.password).toBe('')
    expect(state.rememberMe).toBe(false)

    const unset: Record<string, unknown> = {}
    applyLoginPrefill(unset, { email: 'invitee@example.com' })
    expect(unset.rememberMe).toBeUndefined()
  })

  it('T3: no prefill leaves the state alone, including a box the user ticked', () => {
    const unticked: Record<string, unknown> = { email: '', password: '', rememberMe: false }
    applyLoginPrefill(unticked, {})
    expect(unticked).toEqual({ email: '', password: '', rememberMe: false })

    const ticked: Record<string, unknown> = { email: 'a@b.c', password: 'x', rememberMe: true }
    applyLoginPrefill(ticked, { email: undefined, password: undefined })
    expect(ticked).toEqual({ email: 'a@b.c', password: 'x', rememberMe: true })
  })
})
