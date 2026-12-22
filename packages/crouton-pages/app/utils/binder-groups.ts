/**
 * Grouping for a collection binder list grouped by a field (#4449).
 *
 * Pure (no Nuxt imports) so it is unit-tested directly and used by
 * `CollectionBinderRenderer.vue` and `useNavigation`.
 *
 * - `binderListParams` gives a binder's list request its `sort` (only when
 *   `sortField` is set) and `order` (`sortOrder`, else `asc`); the binder page
 *   and `useNavigation` both use it (#4450).
 * - `listOf` reads a list response in any of the shapes the endpoints answer:
 *   `{ data: [...] }` (public), `{ items: [...] }`, or a bare array.
 * - `refItemLabel` labels a referenced item in the page language: the locale's
 *   translated `title`, else the base `title`, else the same for `name`, else the id.
 *   (Not `useT().tContent`: that tries the default language's translation before the base field.)
 * - `buildBinderGroups` groups items by `groupBy`, heads each group with the
 *   referenced item's label and sorts by its `order`; a key with no referenced
 *   item keeps the key as label and goes last. Ties keep the items' order.
 * - `binderShowsItem` says whether a binder shows an item (#4426): no
 *   `config.filter` → yes; `filter = { field, value }` (both non-empty strings) →
 *   only when `item[field] === value`; anything else (half-filled, unknown field,
 *   a list value) → no, so a broken filter shows nothing, never everything. The
 *   page, menu, item addresses, collection block and public API all use it.
 */

export type BinderItem = Record<string, any>

export interface BinderGroup {
  key: string
  label: string
  order: number
  items: BinderItem[]
}

interface GroupRef { label: string, order: number }

const UNKNOWN_REF: Omit<GroupRef, 'label'> = { order: 999 }

export function binderListParams(config?: Record<string, unknown> | null): Record<string, string> {
  const c = config ?? {}
  const params: Record<string, string> = { order: String(c.sortOrder || 'asc') }
  if (c.sortField) params.sort = String(c.sortField)
  return params
}

function isFilledString(v: unknown): v is string {
  return typeof v === 'string' && v !== ''
}

/** `{ field, value }` when the filter is well-formed, else `null`. */
function validFilter(filter: unknown): { field: string, value: string } | null {
  const { field, value } = Object(filter) as Record<string, unknown>
  return isFilledString(field) && isFilledString(value) ? { field, value } : null
}

export function binderShowsItem(config: Record<string, any> | null | undefined, item: BinderItem | null | undefined): boolean {
  const filter = config?.filter
  if (filter == null) return true
  const valid = validFilter(filter)
  return !!valid && Object(item)[valid.field] === valid.value
}

export function listOf(res: unknown): BinderItem[] {
  const r = Object(res) as Record<string, any>
  return [r.data, r.items, res].find(Array.isArray) || []
}

function fieldIn(item: BinderItem, locale: string, field: string): string | undefined {
  const value = item.translations?.[locale]?.[field] || item[field]
  return value ? String(value) : undefined
}

export function refItemLabel(item: BinderItem, locale: string): string {
  return fieldIn(item, locale, 'title') ?? fieldIn(item, locale, 'name') ?? String(item.id)
}

function refMap(refList: unknown, locale: string): Map<string, GroupRef> {
  const map = new Map<string, GroupRef>()
  for (const ref of listOf(refList)) {
    map.set(String(ref.id), { label: refItemLabel(ref, locale), order: ref.order ?? 0 })
  }
  return map
}

function groupKeyOf(item: BinderItem, groupBy: string): string {
  return String(item[groupBy] || '_ungrouped')
}

export function buildBinderGroups(opts: {
  items: BinderItem[]
  groupBy: string | null | undefined
  refList?: unknown
  locale: string
}): BinderGroup[] {
  const { items, groupBy, refList, locale } = opts
  if (!groupBy) return []

  const refs = refMap(refList, locale)
  const groups = new Map<string, BinderGroup>()
  for (const item of items) {
    const key = groupKeyOf(item, groupBy)
    const group = groups.get(key) ?? { key, ...UNKNOWN_REF, label: key, ...refs.get(key), items: [] }
    group.items.push(item)
    groups.set(key, group)
  }

  return Array.from(groups.values()).sort((a, b) => a.order - b.order)
}
