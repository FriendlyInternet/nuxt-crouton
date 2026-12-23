/**
 * Editor rules for a binder page's `config.filter` (#5574). The filter itself is applied by
 * `binderShowsItem` (`binder-groups.ts`, #4426); these helpers decide which fields an editor may
 * filter on and how the stored config changes when they pick one.
 */

/** The "All items" option of the Show select — no filter stored. */
export const ALL_ITEMS = '__all__'

export interface BinderFilterField {
  field: string
  label: string
  target: string
}

interface FilterableConfig {
  references?: Record<string, string>
  fields?: Array<{ name: string, type?: string, label?: string }>
}

/**
 * One option per single-value reference field whose target collection is registered.
 * List-type references (`type: 'array'`) and unregistered targets are left out — the value
 * picker could not load an unregistered target.
 */
export function binderFilterFields(
  collectionConfig: FilterableConfig | null | undefined,
  getConfig: (name: string) => unknown
): BinderFilterField[] {
  const { references = {}, fields = [] } = collectionConfig ?? {}
  const defs = new Map(fields.map(f => [f.name, f]))
  return Object.entries(references)
    .filter(([field, target]) => isSingleReference(defs.get(field)) && !!getConfig(target))
    .map(([field, target]) => ({ field, label: fieldLabel(defs.get(field)!), target }))
}

type FieldDef = NonNullable<FilterableConfig['fields']>[number]

function isSingleReference(def: FieldDef | undefined): boolean {
  return !!def && def.type !== 'array'
}

function fieldLabel(def: FieldDef): string {
  return def.label || def.name
}

/** A new config bound to `collection`; any filter is removed (sort and group stay). */
export function withBinderCollection<T extends Record<string, any>>(config: T | null | undefined, collection: string | undefined): Record<string, any> {
  const next: Record<string, any> = { ...(config ?? {}), collection }
  delete next.filter
  return next
}

/** A new config with `filter` set, or with the `filter` key removed when `filter` is null. */
export function withBinderFilter<T extends Record<string, any>>(
  config: T | null | undefined,
  filter: { field: string, value: string } | null
): Record<string, any> {
  const next: Record<string, any> = { ...(config ?? {}) }
  if (filter) next.filter = { field: filter.field, value: filter.value }
  else delete next.filter
  return next
}
