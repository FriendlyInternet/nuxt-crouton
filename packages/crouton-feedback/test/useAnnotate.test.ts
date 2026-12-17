// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useAnnotate } from '../src/runtime/composables/useAnnotate'
import { setConsoleVisit, resetConsoleVisit } from '../src/runtime/tools/console-visit'

// covers: T2 (#5350) — Send carries the console visit and shows a linked ticket toast.
const g = globalThis as Record<string, unknown>
const original$fetch = g.$fetch

const a = useAnnotate()

/** Open the comment panel on a real element, as a click would. */
function openPanel(): void {
  const el = document.createElement('button')
  el.id = 'target'
  document.body.appendChild(el)
  a.panel.value = { el, file: 'app/X.vue', left: 8, top: 8 }
}

const posted = () => (g.$fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body

describe('useAnnotate send', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetConsoleVisit()
    a.dismissToast()
    openPanel()
  })
  afterEach(() => {
    vi.useRealTimers()
    g.$fetch = original$fetch
    document.body.innerHTML = ''
  })

  it('flushes the console visit once and sends its session + start', async () => {
    const flush = vi.fn()
    setConsoleVisit({ session: '8vpxq0yg', start: 1_700_000_000_000, flush })
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi')
    expect(flush).toHaveBeenCalledOnce()
    expect(posted().visit).toEqual({ session: '8vpxq0yg', start: 1_700_000_000_000 })
    expect(posted().commentText).toBe('hi')
  })

  it('a flush that throws does not block Send', async () => {
    setConsoleVisit({ session: 'abc', start: 1, flush: () => { throw new Error('boom') } })
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi')
    expect(g.$fetch).toHaveBeenCalledOnce()
  })

  it('without a visit the body has no visit key', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi')
    expect('visit' in posted()).toBe(false)
  })

  it('an answer with issueUrl shows a linked toast that stays until dismissed', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true, issueUrl: 'https://github.com/o/r/issues/77', issueNumber: 77 }, error: null }))
    await a.send('hi')
    expect(a.toast.value).toBe('Ticket #77 créé')
    expect(a.toastLink.value).toBe('https://github.com/o/r/issues/77')
    vi.advanceTimersByTime(5000)
    expect(a.toast.value).toBe('Ticket #77 créé')
    expect(a.toastLink.value).toBe('https://github.com/o/r/issues/77')
    a.dismissToast()
    expect(a.toast.value).toBeNull()
    expect(a.toastLink.value).toBeNull()
  })

  it('a refused answer shows why it was not sent', async () => {
    g.$fetch = vi.fn(async () => ({ data: null, error: 'Unknown feedback sink' }))
    await a.send('hi')
    expect(a.toast.value).toBe('Not sent: Unknown feedback sink')
    g.$fetch = vi.fn(async () => ({ data: null, error: null }))
    openPanel()
    await a.send('hi')
    expect(a.toast.value).toBe('Not sent')
  })

  it('a 401 asks for the review login; any other failure says the request failed', async () => {
    g.$fetch = vi.fn(async () => { throw Object.assign(new Error('x'), { statusCode: 401 }) })
    await a.send('hi')
    expect(a.toast.value).toBe('Sign in with the review login to send feedback')
    g.$fetch = vi.fn(async () => { throw Object.assign(new Error('x'), { status: 500 }) })
    openPanel()
    await a.send('hi')
    expect(a.toast.value).toBe('Request failed')
    g.$fetch = vi.fn(async () => { throw undefined })
    openPanel()
    await a.send('hi')
    expect(a.toast.value).toBe('Request failed')
  })

  it('a plain ok answer shows "Sent ✓", which clears after 2600 ms', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi')
    expect(a.toast.value).toBe('Sent ✓')
    expect(a.toastLink.value).toBeNull()
    vi.advanceTimersByTime(2600)
    expect(a.toast.value).toBeNull()
  })
})
