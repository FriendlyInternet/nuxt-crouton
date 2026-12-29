import { describe, it, expect, vi } from 'vitest'
import { createSessionExpiryHandler, isWatched401, openLogin, wrapFetch, type SessionExpiryDeps } from '../../app/utils/sessionExpiry'

const ORIGIN = 'https://app.example'
const TEAM_URL = `${ORIGIN}/api/teams/t1/main-items`

function makeDeps(over: Partial<SessionExpiryDeps> = {}) {
  const calls: string[] = []
  const deps: SessionExpiryDeps = {
    origin: ORIGIN,
    isSignedIn: () => true,
    isLoginOpen: () => false,
    currentAddress: vi.fn(() => '/admin/t1/items?tab=2#row-3'),
    checkSession: vi.fn(async () => ({ data: null, error: null })),
    clearState: vi.fn(() => { calls.push('clear') }),
    redirect: vi.fn((address: string) => { calls.push(`redirect:${address}`) }),
    ...over
  }
  return { deps, calls }
}

describe('createSessionExpiryHandler', () => {
  // covers: T1
  it('T1: signed in + session gone → clears state first, then one redirect to the address from before the check', async () => {
    let address = '/admin/t1/items?tab=2#row-3'
    const { deps, calls } = makeDeps({
      currentAddress: () => address,
      checkSession: vi.fn(async () => {
        address = '/somewhere-else' // the page moves while we wait
        return { data: null, error: null }
      })
    })
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(calls).toEqual(['clear', 'redirect:/admin/t1/items?tab=2#row-3'])
    expect(deps.clearState).toHaveBeenCalledTimes(1)
    expect(deps.redirect).toHaveBeenCalledTimes(1)
  })

  it('T1: a payload without a session also counts as gone', async () => {
    const { deps, calls } = makeDeps({ checkSession: async () => ({ data: { session: null } }) })
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(calls).toEqual(['clear', 'redirect:/admin/t1/items?tab=2#row-3'])
  })

  // covers: T2
  it('T2: session still valid → nothing', async () => {
    const { deps } = makeDeps({ checkSession: vi.fn(async () => ({ data: { session: { id: 's1' } }, error: null })) })
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(deps.checkSession).toHaveBeenCalledTimes(1)
    expect(deps.clearState).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
  })

  // covers: T3
  it('T3: the check answers an error (500) → nothing', async () => {
    const { deps } = makeDeps({ checkSession: async () => ({ data: null, error: { status: 500 } }) })
    await expect(createSessionExpiryHandler(deps)(TEAM_URL)).resolves.toBeUndefined()
    expect(deps.clearState).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
  })

  it('T3: the check throws (network) → nothing, and the handler does not throw', async () => {
    const { deps } = makeDeps({ checkSession: async () => { throw new TypeError('Failed to fetch') } })
    const handler = createSessionExpiryHandler(deps)
    await expect(handler(TEAM_URL)).resolves.toBeUndefined()
    expect(deps.clearState).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
    // the running flag is released afterwards
    const ok = makeDeps()
    await createSessionExpiryHandler(ok.deps)(TEAM_URL)
    expect(ok.deps.redirect).toHaveBeenCalledTimes(1)
  })

  // covers: T4
  it('T4: nobody signed in → no check, nothing', async () => {
    const { deps } = makeDeps({ isSignedIn: () => false })
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(deps.checkSession).not.toHaveBeenCalled()
    expect(deps.clearState).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
  })

  // covers: T5
  it('T5: five 401s at once → one check, one redirect', async () => {
    let resolve!: (v: { data: null, error: null }) => void
    const pending = new Promise<{ data: null, error: null }>((r) => { resolve = r })
    const { deps } = makeDeps({ checkSession: vi.fn(() => pending) })
    const handler = createSessionExpiryHandler(deps)
    const runs = Array.from({ length: 5 }, () => handler(TEAM_URL))
    resolve({ data: null, error: null })
    await Promise.all(runs)
    expect(deps.checkSession).toHaveBeenCalledTimes(1)
    expect(deps.redirect).toHaveBeenCalledTimes(1)
    expect(deps.clearState).toHaveBeenCalledTimes(1)
  })

  // covers: T6
  it('T6: a 401 from /api/auth/ or another site → nothing', async () => {
    const { deps } = makeDeps()
    const handler = createSessionExpiryHandler(deps)
    await handler('/api/auth/get-session')
    await handler(`${ORIGIN}/api/auth/get-session?disableCookieCache=true`)
    await handler('https://other.example/api/x')
    expect(deps.checkSession).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
  })

  // covers: T7
  it('T7: login window already open → nothing, no check', async () => {
    const { deps } = makeDeps({ isLoginOpen: () => true })
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(deps.checkSession).not.toHaveBeenCalled()
    expect(deps.redirect).not.toHaveBeenCalled()
  })
})

describe('isWatched401', () => {
  // covers: T6
  it('T6: watches same-site calls outside /api/auth/', () => {
    expect(isWatched401('/api/teams/t1/main-items', ORIGIN)).toBe(true)
    expect(isWatched401(TEAM_URL, ORIGIN)).toBe(true)
    expect(isWatched401('/api/auth/get-session', ORIGIN)).toBe(false)
    expect(isWatched401('https://other.example/api/x', ORIGIN)).toBe(false)
  })
})

describe('wrapFetch', () => {
  // covers: T8
  it('T8: returns the original promise and Response unchanged, calls back only on 401', async () => {
    const res401 = { status: 401 }
    const res200 = { status: 200 }
    const onUnauthorized = vi.fn()
    const orig = vi.fn(async (input: unknown) => (String(input).includes('bad') ? res401 : res200))
    const wrapped = wrapFetch(orig, onUnauthorized)

    const ok = wrapped('/api/good')
    expect(ok).toBe(orig.mock.results[0]!.value)
    expect(await ok).toBe(res200)
    const bad = wrapped(new URL(`${ORIGIN}/api/bad`))
    expect(bad).toBe(orig.mock.results[1]!.value)
    expect(await bad).toBe(res401)
    await Promise.resolve()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).toHaveBeenCalledWith(`${ORIGIN}/api/bad`)
  })

  it('T8: passes a rejection through unchanged and handles a Request input', async () => {
    const err = new TypeError('Failed to fetch')
    const onUnauthorized = vi.fn()
    const rejecting = wrapFetch(vi.fn(() => Promise.reject(err)), onUnauthorized)
    await expect(rejecting('/api/x')).rejects.toBe(err)

    const fromRequest = wrapFetch(vi.fn(async () => ({ status: 401 })), onUnauthorized)
    await fromRequest({ url: `${ORIGIN}/api/req` })
    await Promise.resolve()
    expect(onUnauthorized).toHaveBeenCalledWith(`${ORIGIN}/api/req`)
  })

  it('T8: resolves before a still-pending check', async () => {
    let checkDone = false
    const onUnauthorized = vi.fn(() => new Promise<void>(() => { /* never settles */ }).finally(() => { checkDone = true }))
    const wrapped = wrapFetch(vi.fn(async () => ({ status: 401 })), onUnauthorized)
    const res = await wrapped('/api/x')
    expect(res.status).toBe(401)
    await Promise.resolve()
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(checkDone).toBe(false)
  })
})

describe('openLogin', () => {
  // The plugin (auth-401-redirect.client.ts) wires `redirect` exactly like this: through openLogin.
  function wired(loginPath: string) {
    const openWindow = vi.fn()
    const navigate = vi.fn()
    const { deps } = makeDeps({ redirect: (address: string) => openLogin(loginPath, address, { openWindow, navigate }) })
    return { deps, openWindow, navigate }
  }

  it('the standard /auth/login opens the window directly, no navigation (a leave guard would hold it)', async () => {
    const { deps, openWindow, navigate } = wired('/auth/login')
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(openWindow).toHaveBeenCalledTimes(1)
    expect(openWindow).toHaveBeenCalledWith('/admin/t1/items?tab=2#row-3')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('another login path still navigates, with the address to come back to', async () => {
    const { deps, openWindow, navigate } = wired('/custom/sign-in')
    await createSessionExpiryHandler(deps)(TEAM_URL)
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/custom/sign-in', '/admin/t1/items?tab=2#row-3')
    expect(openWindow).not.toHaveBeenCalled()
  })
})
