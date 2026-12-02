/**
 * The one sort rule for sibling pages (#4649): lowest `order` first, ties broken by id.
 *
 * Ids are compared by plain character code — the same as SQLite's default BINARY collation
 * (`ORDER BY id` on D1), so the Workspace list, the reorder logic and the server's home-page
 * pick all agree on which tied page comes first. `localeCompare` would not: it puts 'ab'
 * before 'Zb', SQLite does the opposite.
 */
type OrderedPage = { order?: number | null, id?: string | null }

const orderOf = (p: OrderedPage): number => p.order ?? 0
const idOf = (p: OrderedPage): string => p.id ?? ''

/** Character-code comparison (SQLite BINARY), never locale-aware. */
function compareIds(a: string, b: string): number {
  return Number(a > b) - Number(a < b)
}

export function comparePageOrder(a: OrderedPage, b: OrderedPage): number {
  return orderOf(a) - orderOf(b) || compareIds(idOf(a), idOf(b))
}
