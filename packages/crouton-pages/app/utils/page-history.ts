/**
 * The page editor's History lines name what each save changed (#5798): the page Save stores
 * `metadata.fields` (the unsaved card's `{ field, locale?, from?, to? }` shape, see
 * `pageActivityMetadata`), and these turn it into the timeline's `line-changes`.
 * Pure. Contract: `test/page-history.test.ts`.
 */
import { pageUnsavedFieldLabelKey, type PageUnsavedChange } from './page-unsaved'

/** The shape `CroutonActivityTimeline`'s `line-changes` takes (crouton-events `ActivityLineChange`). */
export interface PageHistoryLineChange {
  label: string
  locale?: string
  detail?: string
}

const OPTIONAL_STRINGS = ['locale', 'from', 'to'] as const
const isOptionalString = (v: unknown) => v === undefined || typeof v === 'string'
const isNonEmptyString = (v: unknown) => typeof v === 'string' && v !== ''

/** The entry as a record, or an empty one for anything that isn't an object. */
function asRecord(entry: unknown): Record<string, unknown> {
  return entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
}

function isField(entry: unknown): entry is PageUnsavedChange {
  const e = asRecord(entry)
  return isNonEmptyString(e.field) && OPTIONAL_STRINGS.every(key => isOptionalString(e[key]))
}

/** `metadata.fields` when it is a list, else `[]`. */
function storedFields(metadata: unknown): unknown[] {
  const fields = asRecord(metadata).fields
  return Array.isArray(fields) ? fields : []
}

/**
 * An entry's changed fields, `content` first and the rest in stored order; undefined when
 * `metadata.fields` is missing, empty or has any malformed entry (the line stays as today).
 */
export function historyFields(metadata: unknown): PageUnsavedChange[] | undefined {
  const fields = storedFields(metadata)
  if (!fields.length || !fields.every(isField)) return undefined
  const rank = (f: PageUnsavedChange) => (f.field === 'content' ? 0 : 1)
  return [...fields].sort((a, b) => rank(a) - rank(b))
}

/** The timeline's changes for one History entry: label, language and « old » → « new » (as `Editor/UnsavedCard.vue`). */
export function historyLineChanges(
  event: { metadata?: Record<string, unknown> | null },
  t: (key: string) => string,
): PageHistoryLineChange[] | undefined {
  return historyFields(event?.metadata)?.map(({ field, locale, from, to }) => ({
    label: t(pageUnsavedFieldLabelKey(field)),
    locale,
    detail: to !== undefined ? `« ${from ?? ''} » → « ${to} »` : undefined,
  }))
}
