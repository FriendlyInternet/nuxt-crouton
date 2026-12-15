import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  toEventValue,
  getChangeDisplay,
  MAX_LOGGED_VALUE,
  LONG_VALUE_MARKER
} from '../event-display'

describe('toEventValue (T1) — empty values', () => {
  it('turns undefined into null', () => {
    expect(toEventValue(undefined)).toBeNull()
  })
  it('turns a function (no JSON) into null', () => {
    expect(toEventValue(() => 1)).toBeNull()
  })
  it('keeps plain values as JSON', () => {
    expect(toEventValue('a')).toBe('"a"')
    expect(toEventValue(0)).toBe('0')
    expect(toEventValue(null)).toBe('null')
  })
})

describe('toEventValue (T2) — long values', () => {
  it('stores a 5,000-char string as the marker', () => {
    expect(toEventValue('x'.repeat(5000))).toBe(LONG_VALUE_MARKER)
  })
  it('keeps a value whose JSON is 999 chars', () => {
    const value = 'y'.repeat(997) // + 2 quotes = 999
    const json = JSON.stringify(value)
    expect(json.length).toBe(999)
    expect(json.length).toBeLessThan(MAX_LOGGED_VALUE)
    expect(toEventValue(value)).toBe(json)
  })
  it('the marker itself is short and valid JSON', () => {
    expect(LONG_VALUE_MARKER.length).toBeLessThanOrEqual(MAX_LOGGED_VALUE)
    expect(typeof JSON.parse(LONG_VALUE_MARKER)).toBe('string')
  })
})

describe('getChangeDisplay long flags (T4)', () => {
  it('flags the marker on both sides', () => {
    const d = getChangeDisplay({ fieldName: 'body', oldValue: LONG_VALUE_MARKER, newValue: LONG_VALUE_MARKER })
    expect(d.isOldLong).toBe(true)
    expect(d.isNewLong).toBe(true)
  })
  it('does not flag ordinary values', () => {
    const d = getChangeDisplay({ fieldName: 'title', oldValue: '"a"', newValue: '"b"' })
    expect(d.isOldLong).toBe(false)
    expect(d.isNewLong).toBe(false)
  })
  it('every locale carries events.changes.longContent', () => {
    for (const locale of ['en', 'fr', 'nl']) {
      const json = JSON.parse(readFileSync(resolve(__dirname, `../../../i18n/locales/${locale}.json`), 'utf8'))
      expect(typeof json.events.changes.longContent, locale).toBe('string')
      expect(json.events.changes.longContent.length, locale).toBeGreaterThan(0)
    }
  })
})
