// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useAnnotate, isOurs } from '../src/runtime/composables/useAnnotate'
import type { AnnotateToast } from '../src/runtime/composables/useAnnotate'
import { setConsoleVisit, resetConsoleVisit } from '../src/runtime/tools/console-visit'

// covers: T2 (#5350) — Send carries the console visit and shows a linked ticket toast.
// covers: T3 (#5375) — every message goes to the caller's `notify` (a Nuxt UI toast).
// covers: T1 (#5400) — every toast carries the crouton-ui class.
// covers: T2 (#5400) — a tap on Open inside a toast with that class counts as ours.
// covers: T2 (#5433) — Send puts the chosen target in the body, and no target key without one.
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

let notify: ReturnType<typeof vi.fn<(t: AnnotateToast) => void>>
/** The last message handed to `notify`. */
const last = (): AnnotateToast => notify.mock.calls.at(-1)![0]

describe('useAnnotate send', () => {
  beforeEach(() => {
    resetConsoleVisit()
    notify = vi.fn<(t: AnnotateToast) => void>()
    openPanel()
  })
  afterEach(() => {
    g.$fetch = original$fetch
    document.body.innerHTML = ''
  })

  it('flushes the console visit once and sends its session + start', async () => {
    const flush = vi.fn()
    setConsoleVisit({ session: '8vpxq0yg', start: 1_700_000_000_000, flush })
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify)
    expect(flush).toHaveBeenCalledOnce()
    expect(posted().visit).toEqual({ session: '8vpxq0yg', start: 1_700_000_000_000 })
    expect(posted().commentText).toBe('hi')
  })

  it('a flush that throws does not block Send', async () => {
    setConsoleVisit({ session: 'abc', start: 1, flush: () => { throw new Error('boom') } })
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify)
    expect(g.$fetch).toHaveBeenCalledOnce()
  })

  it('T2 (#5433): a target of issue is posted as target: issue', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify, 'issue')
    expect(posted().target).toBe('issue')
  })

  it('T2 (#5433): a target of pr is posted as target: pr', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify, 'pr')
    expect(posted().target).toBe('pr')
  })

  it('T2 (#5433): without a target the body has no target key', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify)
    expect('target' in posted()).toBe(false)
  })

  it('without a visit the body has no visit key', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify)
    expect('visit' in posted()).toBe(false)
  })

  it('an answer with issueUrl notifies a ticket toast that stays (duration 0) with an Open action', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true, issueUrl: 'https://github.com/o/r/issues/77', issueNumber: 77 }, error: null }))
    await a.send('hi', notify)
    expect(notify).toHaveBeenCalledOnce()
    expect(last()).toEqual({
      title: 'Ticket #77 créé',
      duration: 0,
      class: 'crouton-ui',
      actions: [{ label: 'Open', to: 'https://github.com/o/r/issues/77', target: '_blank' }]
    })
  })

  it('a refused answer shows why it was not sent', async () => {
    g.$fetch = vi.fn(async () => ({ data: null, error: 'Unknown feedback sink' }))
    await a.send('hi', notify)
    expect(last()).toEqual({ title: 'Not sent: Unknown feedback sink', duration: 2600, class: 'crouton-ui' })
    g.$fetch = vi.fn(async () => ({ data: null, error: null }))
    openPanel()
    await a.send('hi', notify)
    expect(last().title).toBe('Not sent')
  })

  it('a 401 says only the review login can send; any other failure says the request failed', async () => {
    g.$fetch = vi.fn(async () => { throw Object.assign(new Error('x'), { statusCode: 401 }) })
    await a.send('hi', notify)
    expect(last()).toEqual({ title: 'Only the review login can send notes here', duration: 2600, class: 'crouton-ui' })
    g.$fetch = vi.fn(async () => { throw Object.assign(new Error('x'), { status: 500 }) })
    openPanel()
    await a.send('hi', notify)
    expect(last().title).toBe('Request failed')
    g.$fetch = vi.fn(async () => { throw undefined })
    openPanel()
    await a.send('hi', notify)
    expect(last().title).toBe('Request failed')
  })

  it('a plain ok answer notifies "Sent ✓" for 2600 ms with no actions', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true }, error: null }))
    await a.send('hi', notify)
    expect(last()).toEqual({ title: 'Sent ✓', duration: 2600, class: 'crouton-ui' })
    expect(last().actions).toBeUndefined()
  })

  it('T1 (#5400): the ticket, "Sent ✓", "Not sent" and 401/500 toasts all carry the crouton-ui class', async () => {
    const answers: Array<() => Promise<unknown>> = [
      async () => ({ data: { ok: true, issueUrl: 'https://x/issues/1', issueNumber: 1 }, error: null }),
      async () => ({ data: { ok: true }, error: null }),
      async () => ({ data: null, error: 'nope' }),
      async () => { throw Object.assign(new Error('x'), { statusCode: 401 }) },
      async () => { throw Object.assign(new Error('x'), { status: 500 }) }
    ]
    for (const answer of answers) {
      g.$fetch = vi.fn(answer)
      openPanel()
      await a.send('hi', notify)
      expect(last().class).toBe('crouton-ui')
    }
    expect(notify).toHaveBeenCalledTimes(answers.length)
  })

  it('T2 (#5400): a tap on Open inside a toast carrying its own class is ours; a plain page button is not', async () => {
    g.$fetch = vi.fn(async () => ({ data: { ok: true, issueUrl: 'https://x/issues/1', issueNumber: 1 }, error: null }))
    await a.send('hi', notify)
    const t = last()
    // The DOM Nuxt UI renders for it: a toast root (with the toast's class) holding the Open link.
    const root = document.createElement('li')
    root.className = `toast-root ${t.class}`
    const open = document.createElement('a')
    open.textContent = t.actions![0].label
    root.appendChild(open)
    document.body.appendChild(root)
    expect(isOurs(open)).toBe(true)
    const plain = document.createElement('button')
    document.body.appendChild(plain)
    expect(isOurs(plain)).toBe(false)
  })
})
