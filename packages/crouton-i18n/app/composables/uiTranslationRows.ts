/**
 * Pure helpers behind the admin Translations list (TranslationsUiList).
 *
 * The list shows every key from the loaded language files, merged with the
 * team's overrides from the database. These helpers hold that merge and the
 * category filter so they can be unit-tested without a Nuxt runtime.
 */

/** A row as returned by `/api/teams/[team]/translations-ui/with-system`. */
export interface TranslationDbItem {
  id?: string
  keyPath: string
  category: string
  namespace: string
  systemValues: Record<string, string>
  systemId: string | null
  isOverrideable: boolean
  teamValues: Record<string, string> | null
  hasOverride: boolean
  overrideId: string | null
  overrideDescription: string | null
  overrideUpdatedAt: Date | null
}

/** A row in the list — always carries a unique, stable `id` (the keyPath). */
export interface TranslationRow extends TranslationDbItem {
  id: string
}

/**
 * Merge language-file keys with database rows.
 * Language-file keys come first, in order; a key with a database row uses that
 * row; database-only rows are appended at the end. Every row gets `id: keyPath`.
 */
export function buildTranslationRows(
  keys: string[],
  dbItems: TranslationDbItem[] | null | undefined,
  systemValuesFor: (key: string) => Record<string, string>
): TranslationRow[] {
  const dbMap = new Map((dbItems ?? []).map(i => [i.keyPath, i]))
  const fileRows = keys.map(key => dbRow(dbMap.get(key), systemValuesFor) ?? systemRow(key, systemValuesFor(key)))
  const keySet = new Set(keys)
  const dbOnlyRows = [...dbMap.values()].filter(i => !keySet.has(i.keyPath)).map(toRow)
  return [...fileRows, ...dbOnlyRows]
}

function toRow(item: TranslationDbItem): TranslationRow {
  return { ...item, id: item.keyPath }
}

/** A database row for a language-file key; empty `systemValues` are filled from the files. */
function dbRow(
  item: TranslationDbItem | undefined,
  systemValuesFor: (key: string) => Record<string, string>
): TranslationRow | undefined {
  if (!item) return undefined
  const v = item.systemValues
  if (!v || Object.keys(v).length === 0) return toRow({ ...item, systemValues: systemValuesFor(item.keyPath) })
  return toRow(item)
}

function systemRow(key: string, systemValues: Record<string, string>): TranslationRow {
  return {
    id: key,
    keyPath: key,
    category: key.split('.')[0] || 'custom',
    namespace: 'ui',
    systemValues,
    systemId: '',
    isOverrideable: true,
    teamValues: null,
    hasOverride: false,
    overrideId: null,
    overrideDescription: null,
    overrideUpdatedAt: null
  }
}

/** Unique categories, in first-seen order. */
export function translationCategories(rows: Pick<TranslationRow, 'category'>[]): string[] {
  return [...new Set(rows.map(r => r.category))]
}

/**
 * The text a row shows on a phone card, in `locale` (falling back to English):
 * the team's override when it has one for that language, else the system value.
 */
export function rowDisplayText(
  row: Pick<TranslationRow, 'hasOverride' | 'teamValues' | 'systemValues'>,
  locale?: string
): string {
  const team = row.hasOverride ? (row.teamValues ?? {}) : {}
  const system = row.systemValues ?? {}
  const pick = (lang: string) => team[lang] || system[lang]
  return (locale && pick(locale)) || pick('en') || ''
}

/** Rows in one category; every row when the category is empty. */
export function filterByCategory<T extends Pick<TranslationRow, 'category'>>(rows: T[], category?: string): T[] {
  if (!category) return rows
  return rows.filter(r => r.category === category)
}
