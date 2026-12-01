/**
 * Field diff + value rule for activity rows written on the server (recordActivity).
 * Mirrors the browser tracker (app/composables/useCroutonEventTracker.ts) so a
 * server-written row reads the same in the Activité log.
 */

export type ActivityOperation = 'create' | 'update' | 'delete'

export interface EventChange {
  fieldName: string
  oldValue: string | null
  newValue: string | null
}

// TODO(#4679): share with app/utils/event-display toEventValue once #4557 lands on main

/** Longest JSON a logged value may be; longer values are stored as `LONG_VALUE_MARKER`. */
export const MAX_LOGGED_VALUE = 1000

/** Stored instead of a value whose JSON is over `MAX_LOGGED_VALUE` characters. */
export const LONG_VALUE_MARKER = JSON.stringify('(changed — long content not stored)')

/**
 * The string logged for a value: `undefined` (and functions/symbols) → `null`,
 * JSON over `MAX_LOGGED_VALUE` characters → `LONG_VALUE_MARKER`, otherwise the JSON.
 */
export function toEventValue(value: unknown): string | null {
  if (value === undefined) return null
  const json = JSON.stringify(value)
  if (json === undefined) return null
  if (json.length > MAX_LOGGED_VALUE) return LONG_VALUE_MARKER
  return json
}

/** Internal fields never shown as a change. */
const SKIP_FIELDS = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'teamId', 'owner'])

type Row = Record<string, unknown>

const loggable = (row: Row) => Object.keys(row).filter(key => !SKIP_FIELDS.has(key))

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function createChanges(_before: Row, after: Row): EventChange[] {
  return loggable(after).map(key => ({ fieldName: key, oldValue: null, newValue: toEventValue(after[key]) }))
}

function updateChanges(before: Row, after: Row): EventChange[] {
  return loggable(after)
    .filter(key => !sameValue(before[key], after[key]))
    .map(key => ({ fieldName: key, oldValue: toEventValue(before[key]), newValue: toEventValue(after[key]) }))
}

function deleteChanges(before: Row): EventChange[] {
  return loggable(before).map(key => ({ fieldName: key, oldValue: toEventValue(before[key]), newValue: null }))
}

const BUILDERS: Record<ActivityOperation, (before: Row, after: Row) => EventChange[]> = {
  create: createChanges,
  update: updateChanges,
  delete: deleteChanges
}

/**
 * Build the change list for one operation:
 * - create: every non-internal key of `after`, oldValue null
 * - update: only keys of `after` whose JSON differs from `before`
 * - delete: every non-internal key of `before`, newValue null
 */
export function buildActivityChanges(
  operation: ActivityOperation,
  before?: Row | null,
  after?: Row | null
): EventChange[] {
  const build = BUILDERS[operation]
  return build ? build(before ?? {}, after ?? {}) : []
}
