import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { activeWaits, deriveWaitKey, parseWaitReport } from '../server/utils/gh-wait-core'

// #4909 T1: the GitHub limit banner's rules — signed reports only, field checks, ended waits dropped.

const SECRET = 'webhook-secret'
const NOW = Date.parse('2026-12-07T21:00:00Z')
const iso = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()
const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', deriveWaitKey(secret)).update(body, 'utf8').digest('hex')}`

const report = (over: Record<string, unknown> = {}) => ({
  run_id: '47914353012',
  run_attempt: '1',
  workflow: 'Deploy POCs',
  job: 'deploy',
  leg: '0123456789abcdef',
  counter: 'core',
  secondary: false,
  until: iso(10 * 60_000),
  ...over
})

function parse(body: unknown, header?: string) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  return parseWaitReport(raw, header ?? sign(raw), SECRET, NOW)
}

describe('deriveWaitKey', () => {
  // covers: T1 (key vector)
  it('matches the pinned vector and an HMAC computed here', () => {
    expect(deriveWaitKey('s')).toBe('a5103f02bd79060039d52a0b297c94be3f77f9e009f9a6a320bd8e14c2be6d2a')
    expect(deriveWaitKey(SECRET)).toBe(createHmac('sha256', SECRET).update('gh-wait-report').digest('hex'))
  })
})

describe('parseWaitReport', () => {
  // covers: T1 (G1)
  it('a good signed report → key, value and ttl', () => {
    const r = parse(report({ secondary: 'yes' }))
    expect(r.status).toBe(200)
    expect(r.error).toBeNull()
    expect(r.data!.key).toBe('gh-wait:47914353012:1:deploy:0123456789abcdef')
    expect(r.data!.value).toEqual({
      run_id: '47914353012', run_attempt: '1', workflow: 'Deploy POCs', job: 'deploy',
      leg: '0123456789abcdef', counter: 'core', secondary: true, until: iso(10 * 60_000)
    })
    expect(r.data!.ttlSec).toBe(600 + 120)
  })

  // covers: T1 (G2)
  it('a bad, missing or wrong-key signature → 401', () => {
    const raw = JSON.stringify(report())
    expect(parseWaitReport(raw, 'sha256=00', SECRET, NOW).status).toBe(401)
    expect(parseWaitReport(raw, undefined, SECRET, NOW).status).toBe(401)
    // signed with the raw secret instead of the derived key
    const plain = `sha256=${createHmac('sha256', SECRET).update(raw).digest('hex')}`
    expect(parseWaitReport(raw, plain, SECRET, NOW).status).toBe(401)
    expect(parseWaitReport(raw, sign(raw), '', NOW).status).toBe(401)
    expect(parseWaitReport(raw, sign(raw), SECRET, NOW).data).not.toBeNull()
  })

  // covers: T1 (G2 field checks)
  it.each([
    ['bad JSON', '{not json'],
    ['not an object', '[1]'],
    ['non-digit run_id', report({ run_id: '12a' })],
    ['non-digit run_attempt', report({ run_attempt: 'x' })],
    ['leg not 16 hex', report({ leg: '0123456789ABCDEF' })],
    ['short leg', report({ leg: 'abc' })],
    ['101-char job', report({ job: 'j'.repeat(101) })],
    ['job with \\x01', report({ job: 'a\x01' })],
    ['workflow with \\x7f', report({ workflow: 'a\x7f' })],
    ['workflow with \\n', report({ workflow: 'a\n' })],
    ['counter too long', report({ counter: 'c'.repeat(41) })],
    ['counter a number', report({ counter: 5 })],
    ['until not a time', report({ until: 'soon' })],
    ['until −2 min', report({ until: iso(-2 * 60_000) })],
    ['until +66 min', report({ until: iso(66 * 60_000) })]
  ])('%s → 400, nothing to store', (_name, body) => {
    const r = parse(body)
    expect(r.status).toBe(400)
    expect(r.data).toBeNull()
  })

  // covers: T1 (G2 edges)
  it('until −30 s is accepted; ttl never below 60 s; a null counter is fine', () => {
    const r = parse(report({ until: iso(-30_000), counter: null }))
    expect(r.status).toBe(200)
    expect(r.data!.ttlSec).toBe(90)
    expect(r.data!.value.counter).toBeNull()
  })

  // covers: T1 (real capitalised names)
  it('a real capitalised workflow and job are accepted verbatim', () => {
    const r = parse(report({ workflow: 'Auto-merge epic sub-PRs', job: 'Deploy_App-1' }))
    expect(r.status).toBe(200)
    expect(r.data!.value.workflow).toBe('Auto-merge epic sub-PRs')
    expect(r.data!.value.job).toBe('Deploy_App-1')
    expect(r.data!.key).toBe('gh-wait:47914353012:1:Deploy_App-1:0123456789abcdef')
  })
})

describe('activeWaits', () => {
  // covers: T1 (G1 two legs + G3)
  it('two legs → two keys, both listed; ended waits dropped; latest until; runUrl built from run_id', () => {
    const a = parse(report({ leg: 'aaaaaaaaaaaaaaaa', until: iso(20 * 60_000) })).data!
    const b = parse(report({ leg: 'bbbbbbbbbbbbbbbb', until: iso(5 * 60_000), run_id: '99' })).data!
    expect(a.key).not.toBe(b.key)
    const ended = { ...a.value, until: iso(-1000) }
    const sneaky = { ...b.value, runUrl: 'https://evil.example/x' }
    const res = activeWaits([a.value, ended, sneaky, null, 'junk'], NOW)
    expect(res.until).toBe(iso(20 * 60_000))
    expect(res.jobs.map(j => j.until)).toEqual([iso(5 * 60_000), iso(20 * 60_000)])
    expect(res.jobs[0]!.runUrl).toBe('https://github.com/FriendlyInternet/nuxt-crouton/actions/runs/99')
    expect(res.jobs[1]).toEqual({
      workflow: 'Deploy POCs', job: 'deploy', counter: 'core', until: iso(20 * 60_000),
      runUrl: 'https://github.com/FriendlyInternet/nuxt-crouton/actions/runs/47914353012'
    })
  })

  it('nothing ahead → until null, no jobs', () => {
    expect(activeWaits([{ ...report(), until: iso(-5) }], NOW)).toEqual({ until: null, jobs: [] })
  })
})
