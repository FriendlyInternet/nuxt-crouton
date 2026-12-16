import { describe, it, expect } from 'vitest'
import { formatLogLine, parseLogLine } from '../src/runtime/shared/logLine.mjs'

// #5334 — the log line a ticket carries so scripts/check-log.mjs can fetch that visit's console entries.
const from = Date.UTC(2026, 11, 16, 10, 2)
const to = Date.UTC(2026, 11, 16, 10, 14)
const LINE = { app: 'velo', key: 'staging', session: 'ab12cd34', from, to }
const marker = (v: Record<string, unknown>) => `<!-- crouton-log ${JSON.stringify(v)} -->`

describe('log line (#5334)', () => {
  // covers: T1
  it('format → parse round trip, with a readable human line', () => {
    const text = formatLogLine(LINE)
    expect(text.split('\n')[0]).toBe('Console log: `velo` · `staging` · visit `ab12cd34` · 10:02–10:14 UTC')
    expect(parseLogLine(text)).toEqual({ data: LINE, error: null })
    expect(parseLogLine(formatLogLine({ ...LINE, key: 'pr4650' })).data?.key).toBe('pr4650')
  })

  it('finds the marker inside prose', () => {
    const body = `## What happened\nThe save button did nothing.\n\n${formatLogLine(LINE)}\n\nThanks!`
    expect(parseLogLine(body)).toEqual({ data: LINE, error: null })
  })

  it('two log lines → the last one wins', () => {
    const newer = { ...LINE, session: 'zz99', from: from + 1000, to: to + 1000 }
    expect(parseLogLine(`${formatLogLine(LINE)}\n\nlater:\n${formatLogLine(newer)}`).data).toEqual(newer)
  })

  it('refuses a bad app, key, session or window', () => {
    expect(parseLogLine(marker({ ...LINE, app: '../x' })).error).toBe('Invalid app')
    expect(parseLogLine(marker({ ...LINE, key: 'main' })).error).toBe('Invalid key')
    expect(parseLogLine(marker({ ...LINE, session: 'AB!' })).error).toBe('Invalid session')
    expect(parseLogLine(marker({ ...LINE, session: 'a'.repeat(17) })).error).toBe('Invalid session')
    expect(parseLogLine(marker({ ...LINE, from: to })).error).toBe('Invalid window')
    expect(parseLogLine(marker({ ...LINE, from: to + 1 })).error).toBe('Invalid window')
    expect(parseLogLine(marker({ ...LINE, from: 'x' })).error).toBe('Invalid window')
    expect(parseLogLine('<!-- crouton-log {not json} -->').error).toBe('Bad log line')
    expect(() => formatLogLine({ ...LINE, key: 'main' })).toThrow('Invalid key')
  })

  it('no marker → No log line', () => {
    expect(parseLogLine('Console log: `velo` · `staging` · visit `ab12cd34` · 10:02–10:14 UTC')).toEqual({ data: null, error: 'No log line' })
    expect(parseLogLine(null)).toEqual({ data: null, error: 'No log line' })
  })
})
