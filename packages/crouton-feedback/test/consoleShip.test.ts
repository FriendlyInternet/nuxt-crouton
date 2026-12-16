import { describe, it, expect, vi, afterEach } from 'vitest'
import { createConsoleShipper, createLogGate, createLogSend, describeRequest, packBatches, requestPath, wrapFetchForLogs, LIMIT_MESSAGE, type ShipEntry } from '../src/runtime/tools/console-ship'

// Agreed sender cases on #4620.
function harness(send?: (body: string) => unknown) {
  const bodies: string[] = []
  let tick: () => void = () => {}
  const shipper = createConsoleShipper({
    session: 's1',
    send: send ?? ((body) => { bodies.push(body) }),
    setInterval: (fn) => { tick = fn; return 1 },
    clearInterval: () => {},
    now: () => 0
  })
  const sent = () => bodies.map(b => JSON.parse(b) as { session: string, entries: ShipEntry[] })
  return { shipper, bodies, sent, tick: () => tick() }
}
const entry = (msg: string, level: ShipEntry['level'] = 'log'): ShipEntry => ({ level, msg, path: '/', t: 1 })

describe('console sender (#4620)', () => {
  it('10. 21 entries within a second → a batch of 20 at once, the 21st on the next flush', () => {
    const h = harness()
    for (let i = 0; i < 21; i++) h.shipper.push(entry(`m${i}`))
    expect(h.sent()).toHaveLength(1)
    expect(h.sent()[0]!.entries).toHaveLength(20)
    h.tick()
    expect(h.sent()).toHaveLength(2)
    expect(h.sent()[1]!.entries.map(e => e.msg)).toEqual(['m20'])
  })

  it('11. the same message 100 times in a row → one entry with repeat: 100', () => {
    const h = harness()
    for (let i = 0; i < 100; i++) h.shipper.push(entry('same'))
    h.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.sent()[0]!.entries).toEqual([{ level: 'log', msg: 'same', path: '/', t: 1, repeat: 100 }])
  })

  it('12. entry 501 is not sent; one "limit reached" entry follows entry 500', () => {
    const h = harness()
    for (let i = 1; i <= 501; i++) h.shipper.push(entry(`m${i}`))
    h.tick()
    const msgs = h.sent().flatMap(b => b.entries.map(e => e.msg))
    expect(msgs).not.toContain('m501')
    expect(msgs.filter(m => m === LIMIT_MESSAGE)).toHaveLength(1)
    expect(msgs.indexOf(LIMIT_MESSAGE)).toBe(msgs.indexOf('m500') + 1)
    for (let i = 0; i < 50; i++) h.shipper.push(entry(`later${i}`))
    h.tick()
    expect(h.sent().flatMap(b => b.entries.map(e => e.msg)).filter(m => m === LIMIT_MESSAGE)).toHaveLength(1)
  })

  it('13. a failing send → no retry, no console output, the next batch still goes', async () => {
    const calls: string[] = []
    const errSpy = vi.spyOn(console, 'error')
    const logSpy = vi.spyOn(console, 'log')
    const warnSpy = vi.spyOn(console, 'warn')
    let n = 0
    const h = harness((body) => {
      calls.push(body)
      n++
      if (n === 1) return Promise.reject(new Error('offline'))
      if (n === 2) throw new Error('sync fail')
      return undefined
    })
    h.shipper.push(entry('a')); h.tick()
    h.shipper.push(entry('b')); h.tick()
    h.shipper.push(entry('c')); h.tick()
    await new Promise(r => setTimeout(r, 0))
    expect(calls).toHaveLength(3) // one call per batch, nothing retried
    expect(JSON.parse(calls[2]!).entries[0].msg).toBe('c')
    expect(errSpy).not.toHaveBeenCalled()
    expect(logSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  it('14. 50 different 2 KB entries at once → several batches, each ≤ 48 KB, every entry exactly once', () => {
    const bodies: string[] = []
    const shipper = createConsoleShipper({
      session: 's1',
      send: (b) => { bodies.push(b) },
      flushAt: 1000, // queue them all, then one flush
      setInterval: () => 1,
      clearInterval: () => {}
    })
    for (let i = 0; i < 50; i++) shipper.push(entry(`${String(i).padStart(2, '0')}${'x'.repeat(2046)}`))
    shipper.flush()
    expect(bodies.length).toBeGreaterThan(1)
    for (const b of bodies) expect(new TextEncoder().encode(b).length).toBeLessThanOrEqual(48 * 1024)
    const ids = bodies.flatMap(b => JSON.parse(b).entries.map((e: ShipEntry) => e.msg.slice(0, 2)))
    expect(ids.sort()).toEqual(Array.from({ length: 50 }, (_, i) => String(i).padStart(2, '0')))
  })

  it('a beacon flush passes the beacon flag to send', () => {
    const flags: boolean[] = []
    const shipper = createConsoleShipper({ session: 's', send: (_b, o) => { flags.push(o.beacon) }, setInterval: () => 1, clearInterval: () => {} })
    shipper.push(entry('x'))
    shipper.flush(true)
    expect(flags).toEqual([true])
  })
})

describe('sender helpers (#4620)', () => {
  it('packBatches drops an entry too big to fit even alone, keeps the rest', () => {
    const bodies = packBatches('s', ['"a"', `"${'x'.repeat(200)}"`, '"b"'], 50, 100)
    expect(bodies.map(b => JSON.parse(b).entries)).toEqual([['a', 'b']])
  })

  it('packBatches respects the entry cap', () => {
    const bodies = packBatches('s', ['1', '2', '3'], 2, 1000)
    expect(bodies.map(b => JSON.parse(b).entries)).toEqual([[1, 2], [3]])
  })

  it('createLogSend uses sendBeacon on hide, falls back to fetch when it refuses or is missing', () => {
    const fetchFn = vi.fn()
    const beacon = vi.fn(() => true)
    createLogSend(fetchFn, { sendBeacon: beacon })('{}', { beacon: true })
    expect(beacon).toHaveBeenCalledWith('/api/_feedback/logs', expect.any(Blob))
    expect(fetchFn).not.toHaveBeenCalled()

    createLogSend(fetchFn, { sendBeacon: () => false })('{}', { beacon: true })
    expect(fetchFn).toHaveBeenLastCalledWith('/api/_feedback/logs', expect.objectContaining({ method: 'POST', body: '{}', keepalive: true }))

    createLogSend(fetchFn, undefined)('{}', { beacon: false })
    expect(fetchFn).toHaveBeenLastCalledWith('/api/_feedback/logs', expect.objectContaining({ keepalive: false }))
    expect(beacon).toHaveBeenCalledTimes(1)
  })

  it('describeRequest reads Request-like inputs and never throws', () => {
    expect(describeRequest({ url: 'https://a.test/x?y=1', method: 'put' }, undefined)).toEqual({ method: 'PUT', path: '/x' })
    expect(describeRequest(new URL('https://a.test/u?q=1'), { method: 'delete' })).toEqual({ method: 'DELETE', path: '/u' })
    expect(describeRequest(null, undefined)).toEqual({ method: 'GET', path: '' })
  })

  it('requestPath falls back to a plain split on an unparseable URL', () => {
    expect(requestPath('http://[bad/x?y=1')).toBe('http://[bad/x')
  })

  it('dispose stops the timer and never throws', () => {
    const clear = vi.fn(() => { throw new Error('x') })
    const s = createConsoleShipper({ session: 's', send: () => {}, setInterval: () => 7, clearInterval: clear })
    expect(() => s.dispose()).not.toThrow()
    expect(clear).toHaveBeenCalledWith(7)
  })
})

describe('failed fetch recording (#4620)', () => {
  it('records status ≥ 400 with method, path without query, status', async () => {
    const rec = vi.fn()
    const f = wrapFetchForLogs(async () => ({ status: 404 }), rec, 'https://app.test')
    await f('/api/x?code=1', { method: 'post' })
    expect(rec).toHaveBeenCalledWith('warn', ['[fetch] POST /api/x → 404'])
  })

  it('records a 5xx as error and a network failure as error, rethrowing it', async () => {
    const rec = vi.fn()
    await wrapFetchForLogs(async () => ({ status: 500 }), rec, 'https://app.test')('https://app.test/a')
    expect(rec).toHaveBeenLastCalledWith('error', ['[fetch] GET /a → 500'])
    const boom = wrapFetchForLogs(async () => { throw new TypeError('Failed to fetch') }, rec, 'https://app.test')
    await expect(boom('/b')).rejects.toThrow('Failed to fetch')
    expect(rec).toHaveBeenLastCalledWith('error', ['[fetch] GET /b → network error'])
  })

  it('does not record OK responses or the sender\'s own requests', async () => {
    const rec = vi.fn()
    await wrapFetchForLogs(async () => ({ status: 200 }), rec)('/ok')
    await wrapFetchForLogs(async () => ({ status: 500 }), rec)('/api/_feedback/logs', { method: 'POST' })
    expect(rec).not.toHaveBeenCalled()
  })
})

// Agreed case T3 on #5307: the sender starts / stops with the staging review rule.
describe('log gate (#5307)', () => {
  function gateHarness(backlog: ShipEntry[] = []) {
    vi.useFakeTimers()
    const bodies: string[] = []
    const sessions: string[] = []
    const fetchState = { wrapped: false, wraps: 0, unwraps: 0 }
    const gate = createLogGate({
      session: 'page-1',
      makeShipper: (session) => {
        sessions.push(session)
        return createConsoleShipper({ session, send: (body) => { bodies.push(body) } })
      },
      wrapFetch: () => { fetchState.wrapped = true; fetchState.wraps++ },
      unwrapFetch: () => { fetchState.wrapped = false; fetchState.unwraps++ },
      backlog: () => backlog
    })
    const sent = () => bodies.flatMap(b => (JSON.parse(b) as { entries: ShipEntry[] }).entries.map(e => e.msg))
    return { gate, bodies, sessions, fetchState, sent }
  }
  afterEach(() => { vi.useRealTimers() })

  // covers: T3
  it('before start: nothing sent and fetch not wrapped', () => {
    const h = gateHarness()
    h.gate.push(entry('early'))
    h.gate.flush()
    vi.advanceTimersByTime(20_000)
    expect(h.bodies).toEqual([])
    expect(h.fetchState.wrapped).toBe(false)
    expect(h.gate.running()).toBe(false)
  })

  // covers: T3
  it('after start entries are sent and fetch is wrapped; after stop nothing more leaves and fetch is restored', () => {
    const h = gateHarness()
    h.gate.start({ sendBacklog: false })
    expect(h.fetchState.wrapped).toBe(true)
    h.gate.push(entry('one'))
    vi.advanceTimersByTime(5000)
    expect(h.sent()).toEqual(['one'])

    h.gate.push(entry('queued, never sent'))
    h.gate.stop()
    vi.advanceTimersByTime(20_000)
    h.gate.push(entry('after stop'))
    h.gate.flush(true)
    vi.advanceTimersByTime(20_000)
    expect(h.sent()).toEqual(['one'])
    expect(h.fetchState.wrapped).toBe(false)
    expect(h.fetchState.unwraps).toBe(1)
  })

  // covers: T3
  it('the session id is the same across start → stop → start', () => {
    const h = gateHarness()
    h.gate.start({ sendBacklog: false })
    h.gate.stop()
    h.gate.start({ sendBacklog: false })
    h.gate.push(entry('again'))
    h.gate.flush()
    expect(h.sessions).toEqual(['page-1', 'page-1'])
    expect((JSON.parse(h.bodies[0]!) as { session: string }).session).toBe('page-1')
  })

  // covers: T3
  it('start({ sendBacklog: true }) sends the backlog once; a later start does not resend it', () => {
    const h = gateHarness([entry('b1'), entry('b2')])
    h.gate.start({ sendBacklog: true })
    h.gate.flush()
    h.gate.stop()
    h.gate.start({ sendBacklog: true })
    h.gate.flush()
    expect(h.sent()).toEqual(['b1', 'b2'])
  })

  // covers: T3
  it('start({ sendBacklog: false }) sends no backlog', () => {
    const h = gateHarness([entry('b1')])
    h.gate.start({ sendBacklog: false })
    h.gate.flush()
    expect(h.bodies).toEqual([])
  })

  // covers: T3
  it('start and stop are idempotent', () => {
    const h = gateHarness()
    h.gate.stop()
    expect(h.fetchState.unwraps).toBe(0)
    h.gate.start({ sendBacklog: false })
    h.gate.start({ sendBacklog: false })
    expect(h.fetchState.wraps).toBe(1)
    expect(h.sessions).toHaveLength(1)
  })
})
