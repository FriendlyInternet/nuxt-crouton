import { toRaw } from 'vue'

/**
 * Has a record form's state moved away from its baseline? Used by `CroutonFormActionButton`
 * to show Save grey while nothing changed (#5132).
 */

type Plain = Record<string, unknown>

const isPlainObject = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

/** `null`, `undefined` and `''` count as the same "empty" value (forms keep `''` where the server sends `null`). */
const isEmpty = (value: unknown) => value === null || value === undefined || value === ''

function copyObject(raw: Plain): Plain {
  const copy: Plain = {}
  for (const key of Object.keys(raw)) copy[key] = snapshot(raw[key])
  return copy
}

/**
 * A deep copy that unwraps Vue proxies at every level and keeps `Date`s as `Date`s.
 * Not a JSON copy (loses Dates) and not a bare `structuredClone` (throws on nested proxies).
 */
export function snapshot<T>(value: T): T {
  const raw = toRaw(value) as unknown
  if (raw instanceof Date) return new Date(raw.getTime()) as T
  if (Array.isArray(raw)) return raw.map(item => snapshot(item)) as T
  return (isPlainObject(raw) ? copyObject(raw) : raw) as T
}

function datesDiffer(a: unknown, b: unknown): boolean {
  return !(a instanceof Date && b instanceof Date && a.getTime() === b.getTime())
}

function arraysDiffer(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return true
  return a.some((item, i) => formChanged(item, b[i]))
}

function objectsDiffer(a: Plain, b: Plain): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].some(key => formChanged(a[key], b[key]))
}

type Kind = 'empty' | 'date' | 'array' | 'object' | 'value'
const isDate = (value: unknown) => value instanceof Date

/** First match wins: [kind, does it apply to (a, b)]. */
const kinds: Array<[Kind, (a: unknown, b: unknown) => boolean]> = [
  ['empty', (a, b) => isEmpty(a) && isEmpty(b)],
  ['date', (a, b) => isDate(a) || isDate(b)],
  ['array', (a, b) => Array.isArray(a) || Array.isArray(b)],
  ['object', (a, b) => isPlainObject(a) && isPlainObject(b)]
]

/** Which comparison applies to a pair of values. */
function kindOf(a: unknown, b: unknown): Kind {
  return kinds.find(([, applies]) => applies(a, b))?.[0] ?? 'value'
}

const differs = {
  empty: () => false,
  date: datesDiffer,
  array: arraysDiffer,
  object: (a: unknown, b: unknown) => objectsDiffer(a as Plain, b as Plain),
  value: (a: unknown, b: unknown) => a !== b
}

/**
 * Deep compare: empty values are equal to each other, Dates compare by time, object key
 * order is ignored (a missing key equals an empty value), array order matters, anything
 * else compares with `!==` (so `3` vs `'3'` is a change).
 * Reads through Vue proxies on purpose (no `toRaw`): a `computed` around it must track every
 * field it reads, or it would never notice an edit. Values compare the same either way.
 */
export function formChanged(baseline: unknown, current: unknown): boolean {
  return differs[kindOf(baseline, current)](baseline, current)
}
