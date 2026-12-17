// @vitest-environment node
/**
 * Auth e-mails send in the background (#5419) — drives the REAL `createAuth`
 * (real better-auth, in-memory adapter). A password reset must answer without
 * waiting for the `crouton:auth:email` hook, so a reset for a real address takes
 * as long as one for an unknown address (no timing leak of who has an account).
 * On Workers the send is handed to `event.waitUntil` so it survives the answer.
 *
 * The hook awaits a deferred promise the test controls, so "answered without
 * waiting" is a race against a 500 ms timer while the hook is still pending.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { createAuth } from '../../../server/lib/auth'

type Payload = { type: string, to: string }

const state = vi.hoisted(() => ({
  db: {} as Record<string, any[]>,
  calls: [] as Payload[],
  finished: [] as Payload[],
  release: [] as Array<(err?: Error) => void>,
  event: undefined as undefined | { waitUntil: (p: Promise<unknown>) => void }
}))

vi.mock('better-auth/adapters/drizzle', () => ({
  drizzleAdapter: () => memoryAdapter(state.db)
}))

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({
    hooks: {
      callHook: (_name: string, payload: Payload) => {
        state.calls.push(payload)
        return new Promise<void>((resolve, reject) => {
          state.release.push((err) => {
            if (err) return reject(err)
            state.finished.push(payload)
            resolve()
          })
        })
      }
    }
  }),
  useEvent: () => {
    if (!state.event) throw new Error('no request context')
    return state.event
  }
}))

const PASSWORD = 'correct-horse-battery'
const KNOWN = 'known.user@example.com'

function build() {
  return createAuth({
    config: {} as any,
    db: { all: async () => [], run: async () => ({}), get: async () => undefined } as any,
    secret: 'y'.repeat(40),
    baseURL: 'http://localhost:3000',
    requireEmailVerification: false
  }) as any
}

const TIMEOUT = Symbol('timeout')
async function answersWithin<T>(p: Promise<T>, ms = 500): Promise<T | typeof TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<typeof TIMEOUT>((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), ms) })
  try {
    return await Promise.race([p, timeout])
  }
  finally {
    clearTimeout(timer)
  }
}

function releaseAll(err?: Error) {
  const pending = state.release.splice(0)
  for (const r of pending) r(err)
}

beforeEach(() => {
  for (const key of Object.keys(state.db)) delete state.db[key]
  Object.assign(state.db, {
    user: [], session: [], account: [], verification: [],
    organization: [], member: [], invitation: [], organizationRole: [], passkey: [], twoFactor: []
  })
  state.calls.length = 0
  state.finished.length = 0
  state.release.length = 0
  state.event = { waitUntil: vi.fn() }
})

afterEach(() => {
  releaseAll()
})

describe('auth e-mails are sent in the background (#5419)', () => {
  it('T1: reset for a real address answers while the hook is pending; its send reaches event.waitUntil', async () => {
    const auth = build()
    await auth.api.signUpEmail({ body: { email: KNOWN, password: PASSWORD, name: 'Known' } })
    releaseAll() // nothing pending from sign-up
    const waitUntil = vi.fn()
    state.event = { waitUntil }

    const unknown = await answersWithin(auth.api.requestPasswordReset({ body: { email: 'nobody@example.com' } }))
    expect(unknown).not.toBe(TIMEOUT)
    expect(waitUntil).not.toHaveBeenCalled()

    const known = await answersWithin(auth.api.requestPasswordReset({ body: { email: KNOWN } }))
    expect(known).not.toBe(TIMEOUT)
    expect(known).toMatchObject({ status: true })

    // The send is still in flight, and the Worker was told to keep it alive.
    expect(state.calls.filter(c => c.type === 'password-reset' && c.to === KNOWN)).toHaveLength(1)
    expect(state.finished.filter(c => c.type === 'password-reset')).toHaveLength(0)
    expect(waitUntil).toHaveBeenCalledTimes(1)
    const handed = waitUntil.mock.calls[0]![0] as Promise<unknown>
    expect(handed).toBeInstanceOf(Promise)

    releaseAll()
    await handed
    expect(state.finished.filter(c => c.type === 'password-reset' && c.to === KNOWN)).toHaveLength(1)
  })

  it('T2: a failing hook never fails the reset and raises no unhandled rejection', async () => {
    const auth = build()
    await auth.api.signUpEmail({ body: { email: KNOWN, password: PASSWORD, name: 'Known' } })
    releaseAll()
    const waitUntil = vi.fn()
    state.event = { waitUntil }

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const res = await answersWithin(auth.api.requestPasswordReset({ body: { email: KNOWN } }))
      expect(res).not.toBe(TIMEOUT)
      expect(res).toMatchObject({ status: true })

      releaseAll(new Error('Resend said no'))
      const handed = waitUntil.mock.calls[0]![0] as Promise<unknown>
      await expect(handed).resolves.toBeUndefined()
      await new Promise(r => setTimeout(r, 20))
      expect(unhandled).toEqual([])
    }
    finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('T3: with no request (useEvent throws) the reset answers at once and the send still finishes', async () => {
    const auth = build()
    await auth.api.signUpEmail({ body: { email: KNOWN, password: PASSWORD, name: 'Known' } })
    releaseAll()
    state.event = undefined

    const res = await answersWithin(auth.api.requestPasswordReset({ body: { email: KNOWN } }))
    expect(res).not.toBe(TIMEOUT)
    expect(state.finished.filter(c => c.type === 'password-reset')).toHaveLength(0)

    await vi.waitFor(() => expect(state.release.length).toBeGreaterThan(0))
    releaseAll()
    await vi.waitFor(() =>
      expect(state.finished.filter(c => c.type === 'password-reset' && c.to === KNOWN)).toHaveLength(1)
    )
  })

  it('T4: an invitation answers before the hook finishes; its send reaches event.waitUntil', async () => {
    const auth = build()
    const owner = await auth.api.signUpEmail({
      body: { email: 'owner@example.com', password: PASSWORD, name: 'Owner' },
      returnHeaders: true
    })
    const cookie = owner.headers.getSetCookie().map((c: string) => c.split(';')[0]).join('; ')
    const org = await auth.api.createOrganization({ body: { name: 'Team', slug: 'team' }, headers: new Headers({ cookie }) })
    releaseAll()
    const waitUntil = vi.fn()
    state.event = { waitUntil }

    const invitation = await answersWithin(auth.api.createInvitation({
      body: { email: 'invitee@example.com', role: 'member', organizationId: org!.id },
      headers: new Headers({ cookie })
    }))
    expect(invitation).not.toBe(TIMEOUT)
    expect((invitation as any).email).toBe('invitee@example.com')

    expect(state.calls.filter(c => c.type === 'invitation' && c.to === 'invitee@example.com')).toHaveLength(1)
    expect(state.finished.filter(c => c.type === 'invitation')).toHaveLength(0)
    expect(waitUntil).toHaveBeenCalledTimes(1)

    releaseAll()
    await (waitUntil.mock.calls[0]![0] as Promise<unknown>)
    expect(state.finished.filter(c => c.type === 'invitation')).toHaveLength(1)
  })
})
