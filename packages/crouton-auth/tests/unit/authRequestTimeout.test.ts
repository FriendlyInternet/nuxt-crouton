/**
 * Auth request time limit (#5941).
 *
 * Rule: an auth request that gets no answer always ends in a visible message.
 *  - T1: the REAL client plugin's auth client aborts a never-answering request
 *    at AUTH_REQUEST_TIMEOUT_MS (15 s), for sign-in and for the session check.
 *  - T2: errors named AbortError / TimeoutError map to NETWORK_TIMEOUT and the
 *    "site did not answer" message — also when the message mentions "fetch".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import en from '../../i18n/locales/en.json'
import nl from '../../i18n/locales/nl.json'
import {
  AUTH_ERROR_CODES,
  getErrorCode,
  getErrorMessage,
  isRequestTimeoutError,
  localizeError
} from '../../app/utils/errors'
import { AUTH_REQUEST_TIMEOUT_MS } from '../../app/utils/authClient'

const TIMEOUT_TEXT = 'The site did not answer. Check your connection and try again.'

const lookup = (src: unknown, key: string) =>
  key.split('.').reduce<any>((node, part) => node?.[part], src)

// A fetch that never answers: it only ends when its signal aborts.
let lastSignal: AbortSignal | undefined
function neverAnsweringFetch(_input: unknown, init?: { signal?: AbortSignal }) {
  lastSignal = init?.signal
  return new Promise((_resolve, reject) => {
    const signal = init?.signal
    if (!signal) return
    signal.addEventListener('abort', () => {
      reject(signal.reason ?? new DOMException('This operation was aborted', 'AbortError'))
    })
  })
}

async function makeClient() {
  vi.stubGlobal('defineNuxtPlugin', (fn: unknown) => fn)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { crouton: { auth: {} } } }))
  const plugin = (await import('../../app/plugins/auth-client.client')).default as unknown as () => {
    provide: { authClient: any }
  }
  return plugin().provide.authClient
}

function track(p: Promise<unknown>) {
  const state: { settled: boolean, error?: any } = { settled: false }
  p.then(() => { state.settled = true }, (e) => { state.settled = true; state.error = e })
  return state
}

describe('auth client time limit (#5941)', () => {
  beforeEach(() => {
    lastSignal = undefined
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(neverAnsweringFetch))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  // covers: T1
  it('the limit is 15 seconds', () => {
    expect(AUTH_REQUEST_TIMEOUT_MS).toBe(15_000)
  })

  // covers: T1
  it('signIn.email rejects with an AbortError at exactly 15 s', async () => {
    const authClient = await makeClient()
    const state = track(authClient.signIn.email({ email: 'a@b.co', password: 'secret123' }))

    await vi.advanceTimersByTimeAsync(14_999)
    expect(state.settled).toBe(false)
    expect(fetch).toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(state.settled).toBe(true)
    expect(state.error?.name).toBe('AbortError')
    expect(lastSignal?.aborted).toBe(true)
  })

  // covers: T1 — per-call fetchOptions (headers) keep the global limit
  it('getSession with its own headers also rejects at 15 s', async () => {
    const authClient = await makeClient()
    const state = track(authClient.getSession({ fetchOptions: { headers: { 'x-test': '1' } } }))

    await vi.advanceTimersByTimeAsync(14_999)
    expect(state.settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    expect(state.settled).toBe(true)
    expect(state.error?.name).toBe('AbortError')
    expect(lastSignal?.aborted).toBe(true)
  })
})

describe('timeout errors map to NETWORK_TIMEOUT (#5941)', () => {
  const t = (k: string) => lookup(en, k) ?? k

  const cases: [string, unknown][] = [
    ['DOMException AbortError (Chromium text)', new DOMException('signal is aborted without reason', 'AbortError')],
    ['DOMException AbortError (Node text)', new DOMException('This operation was aborted', 'AbortError')],
    ['DOMException TimeoutError', new DOMException('The operation timed out.', 'TimeoutError')],
    ['plain Error named AbortError, message mentions fetch', Object.assign(new Error('Failed to fetch'), { name: 'AbortError' })],
    ['plain Error named TimeoutError, message mentions fetch', Object.assign(new Error('fetch failed'), { name: 'TimeoutError' })]
  ]

  // covers: T2
  it.each(cases)('%s', (_label, e) => {
    expect(isRequestTimeoutError(e)).toBe(true)
    expect(getErrorCode(e)).toBe(AUTH_ERROR_CODES.NETWORK_TIMEOUT)
    expect(getErrorMessage(e)).toBe(TIMEOUT_TEXT)
    expect(localizeError(e, t)).toBe(TIMEOUT_TEXT)
  })

  // covers: T2
  it('localizeError translates it', () => {
    const tNl = (k: string) => lookup(nl, k) ?? k
    const e = new DOMException('signal is aborted without reason', 'AbortError')
    expect(localizeError(e, tNl)).toBe('De site antwoordde niet. Controleer je verbinding en probeer het opnieuw.')
  })

  // covers: T2 — other errors are untouched
  it('a plain network error is still NETWORK_ERROR', () => {
    const e = new Error('Failed to fetch')
    expect(isRequestTimeoutError(e)).toBe(false)
    expect(getErrorCode(e)).toBe(AUTH_ERROR_CODES.NETWORK_ERROR)
    expect(isRequestTimeoutError(null)).toBe(false)
    expect(isRequestTimeoutError('AbortError')).toBe(false)
  })
})
