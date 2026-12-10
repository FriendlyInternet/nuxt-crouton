import { asc } from 'drizzle-orm'

/**
 * Order clause for picking the home page (#4649): lowest `order`, ties broken by id —
 * the same rule as the Workspace list (`comparePageOrder`), so the page shown first in
 * the list is the page served at `/`.
 */
export function homepageOrderBy(table: { order: unknown, id: unknown }) {
  return [asc(table.order as any), asc(table.id as any)]
}
