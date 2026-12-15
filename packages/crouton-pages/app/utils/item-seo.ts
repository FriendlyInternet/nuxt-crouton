/**
 * Head values for a collection-binder item page (#4421).
 *
 * - title: the item's `title` role, or null.
 * - description: the `description` role if non-empty, else the `subtitle`
 *   role, else null (never the title — no description tag is better than a
 *   duplicate).
 *
 * `lookup` is the locale-first reader (`useT().tContent`), so values come in
 * the page's language. Unset roles are skipped.
 */
export interface ItemSeoDisplay {
  title?: string | null
  subtitle?: string | null
  description?: string | null
}

export interface ItemSeo {
  title: string | null
  description: string | null
}

export type ItemFieldLookup = (item: Record<string, any>, field: string) => unknown

function toText(value: unknown): string | null {
  return String(value ?? '').trim() || null
}

function read(item: Record<string, any>, field: string | null | undefined, lookup: ItemFieldLookup): string | null {
  return field ? toText(lookup(item, field)) : null
}

export function resolveItemSeo(
  item: Record<string, any>,
  display: ItemSeoDisplay,
  lookup: ItemFieldLookup
): ItemSeo {
  return {
    title: read(item, display.title, lookup),
    description: read(item, display.description, lookup) ?? read(item, display.subtitle, lookup)
  }
}
