import { describe, expect, it } from 'vitest'
import fixture from './fixtures/cf-telemetry-query.json'
import { LOGS_LIMIT, MAX_MINUTES, buildLogsQuery, cfErrorText, mapLogsResponse, parseLogsParams, scrub, workerNameFor } from '../../../scripts/lib/cf-logs-core.mjs'

// Agreed cases 1–6 of #4682. The fixture follows the example answer in Cloudflare's reference for
// POST /accounts/{account_id}/workers/observability/telemetry/query, with step-1 browser entries as `source`.

describe('workerNameFor', () => {
  // covers: T1 (case 1)
  it('names a PR preview Worker', () => {
    expect(workerNameFor('velo', 'pr4650')).toBe('velo-pr4650')
  })
  // covers: T1 (case 2)
  it('refuses anything that is not pr<N>', () => {
    expect(workerNameFor('velo', 'main')).toBeNull()
    expect(workerNameFor('velo', 'pr')).toBeNull()
    expect(workerNameFor('velo', 'pr12;x')).toBeNull()
  })
  // covers: T2 (#5334)
  it('names the staging Worker; main stays null', () => {
    expect(workerNameFor('velo', 'staging')).toBe('velo-staging')
    expect(workerNameFor('velo', 'main')).toBeNull()
  })
})

describe('parseLogsParams', () => {
  // covers: T1 (case 3)
  it('defaults to 60 minutes and no level', () => {
    expect(parseLogsParams({ app: 'velo', key: 'pr4650' })).toEqual({ data: { app: 'velo', key: 'pr4650', minutes: 60 }, error: null })
  })
  // covers: T1 (case 4)
  it('rejects a bad app, key or level and clamps minutes', () => {
    expect(parseLogsParams({ app: '../x', key: 'pr1' }).error).toBe('Invalid app')
    expect(parseLogsParams({ app: 'velo', key: 'main' }).error).toBe('Only PR previews (key=pr<N>) and staging (key=staging) keep browser logs')
    expect(parseLogsParams({ app: 'velo', key: '' }).error).toBe('Only PR previews (key=pr<N>) and staging (key=staging) keep browser logs')
    expect(parseLogsParams({ app: 'velo', key: 'pr1', level: 'debug' }).error).toBe('Invalid level')
    expect(parseLogsParams({ app: 'velo', key: 'pr1', minutes: '999999' }).data?.minutes).toBe(MAX_MINUTES)
    expect(MAX_MINUTES).toBe(10080)
    expect(parseLogsParams({ app: 'velo', key: 'pr1', minutes: '0' }).data?.minutes).toBe(1)
    expect(parseLogsParams({ app: 'velo', key: 'pr1', minutes: 'abc' }).data?.minutes).toBe(60)
    expect(parseLogsParams({ app: 'velo', key: 'pr1', level: 'error' }).data?.level).toBe('error')
  })
  // covers: T1 (#5341)
  it('accepts staging and keeps a valid session; a session read looks back 7 days unless told otherwise', () => {
    expect(parseLogsParams({ app: 'velo', key: 'staging', session: 'ab12cd34' }))
      .toEqual({ data: { app: 'velo', key: 'staging', session: 'ab12cd34', minutes: MAX_MINUTES }, error: null })
    expect(parseLogsParams({ app: 'velo', key: 'staging', session: 'ab12cd34', minutes: '30' }).data?.minutes).toBe(30)
    expect(parseLogsParams({ app: 'velo', key: 'staging' })).toEqual({ data: { app: 'velo', key: 'staging', minutes: 60 }, error: null })
    expect(parseLogsParams({ app: 'velo', key: 'pr4650', session: 'qq11' }).data).toEqual({ app: 'velo', key: 'pr4650', session: 'qq11', minutes: MAX_MINUTES })
    expect(parseLogsParams({ app: 'velo', key: 'staging', session: '' }).data).toEqual({ app: 'velo', key: 'staging', minutes: 60 })
  })
  // covers: T1 (#5341)
  it('refuses a session that is not 1–16 lowercase letters or digits', () => {
    for (const session of ['AB12', 'a b', 'a'.repeat(17), 42]) {
      expect(parseLogsParams({ app: 'velo', key: 'staging', session }).error).toBe('Invalid session')
    }
  })
})

describe('buildLogsQuery', () => {
  // covers: T1 (case 5)
  it('asks for that Worker\'s browser-console entries at one level, in a ms timeframe, limit 200', () => {
    const to = Date.UTC(2026, 11, 1, 15)
    const from = to - 60 * 60_000
    const body = buildLogsQuery({ worker: 'velo-pr4650', level: 'error', from, to })
    expect(body.view).toBe('events')
    expect(body.limit).toBe(200)
    expect(LOGS_LIMIT).toBe(200)
    expect(body.timeframe).toEqual({ from, to })
    expect(body.timeframe.from).toBeLessThan(body.timeframe.to)
    expect(body.timeframe.to).toBeGreaterThan(1e12) // milliseconds, not seconds
    expect(body.parameters.filterCombination).toBe('and')
    expect(body.parameters.filters).toEqual([
      { key: '$metadata.service', operation: 'eq', type: 'string', value: 'velo-pr4650' },
      { key: 'src', operation: 'eq', type: 'string', value: 'browser-console' },
      { key: 'level', operation: 'eq', type: 'string', value: 'error' }
    ])
  })
  it('leaves the level filter out when no level is asked', () => {
    const body = buildLogsQuery({ worker: 'velo-pr4650', from: 1, to: 2 })
    expect(body.parameters.filters.map(f => f.key)).toEqual(['$metadata.service', 'src'])
  })
  // covers: T2 (#5334)
  it('adds a session filter last when a session is asked', () => {
    const body = buildLogsQuery({ worker: 'velo-staging', level: 'warn', session: 'ab12cd34', from: 1, to: 2 })
    expect(body.parameters.filters.map(f => f.key)).toEqual(['$metadata.service', 'src', 'level', 'session'])
    expect(body.parameters.filters.at(-1)).toEqual({ key: 'session', operation: 'eq', type: 'string', value: 'ab12cd34' })
    expect(buildLogsQuery({ worker: 'velo-staging', level: 'warn', from: 1, to: 2 }).parameters.filters.map(f => f.key)).toEqual(['$metadata.service', 'src', 'level'])
  })
})

describe('mapLogsResponse', () => {
  // covers: T1 (case 6)
  it('maps Cloudflare\'s answer to entries, newest first, skipping non-browser events', () => {
    const { entries, error } = mapLogsResponse(fixture)
    expect(error).toBeNull()
    expect(entries.map(e => e.msg)).toEqual(['TypeError: x is undefined', 'from a string source', 'GET /api/teams/x failed (500)', 'slow image'])
    expect(entries[0]).toEqual({ t: 1764599700000, level: 'error', msg: 'TypeError: x is undefined', path: '/dashboard', session: 's1', repeat: 1 })
    expect(entries[2]!.repeat).toBe(4)
    expect(entries[2]!.level).toBe('warn')
  })
  // covers: T1 (case 6)
  it('an unknown shape gives an empty list and an error text, never a throw', () => {
    expect(mapLogsResponse({})).toEqual({ entries: [], error: 'Unexpected answer from Cloudflare' })
    expect(mapLogsResponse(null)).toEqual({ entries: [], error: 'Unexpected answer from Cloudflare' })
    expect(mapLogsResponse({ success: false, errors: [{ code: 10000, message: 'Authentication error' }, { message: 'bad' }] }))
      .toEqual({ entries: [], error: 'Authentication error; bad' })
  })
})

describe('cfErrorText and scrub', () => {
  it('prefers Cloudflare\'s own error messages', () => {
    expect(cfErrorText(Object.assign(new Error('[POST] 403'), { data: { errors: [{ message: 'Not allowed' }] } }))).toBe('Not allowed')
    expect(cfErrorText(new Error('network down'))).toBe('network down')
  })
  it('hides every occurrence of the token', () => {
    expect(scrub('a tok-SECRET-123 b tok-SECRET-123', 'tok-SECRET-123')).toBe('a [redacted] b [redacted]')
    expect(scrub(null, 'tok')).toBeNull()
  })
})
