/**
 * Readable addresses (#5346): does this collection opt in to the per-language slug lookup?
 *
 * Opted in ⇔ a `string` field named `slug` that is in the MERGED translatable list
 * (`config.translations.collections[plural]`, as resolved by `resolveTranslationConfig`) —
 * however it got there (the field's `meta.translatable`, the collection flag, or crouton.config).
 *
 * An opted-in slug must not be `required` (the generated validation would refuse the row before
 * the slug can be filled) or `unique` (a team + base-column index turns a same-moment save into an
 * error instead of a suffix) — `crouton config` refuses it.
 */
interface SlugField {
  name: string
  type: string
  meta?: Record<string, any>
}

export interface SlugOptIn {
  locales: string[]
  defaultLocale: string
}

type Config = Record<string, any> | null | undefined

// The merged translatable list resolveTranslationConfig wrote for this collection
function translatableFields(config: Config, plural: string): string[] {
  return config?.translations?.collections?.[plural] ?? []
}

function isStringSlug(f: SlugField): boolean {
  return f.name === 'slug' && f.type === 'string'
}

function findTranslatableSlug(fields: SlugField[] | undefined, config: Config, plural: string): SlugField | undefined {
  if (!translatableFields(config, plural).includes('slug')) return undefined
  return (fields ?? []).find(isStringSlug)
}

function assertNotRequiredOrUnique(field: SlugField, collection: string): void {
  const meta = field.meta ?? {}
  if (meta.required || meta.unique) {
    throw new Error(`Collection "${collection}": a translatable "slug" field must not be required or unique — slugs are filled on save and kept unique per language (#5346)`)
  }
}

// Same locale mapping as generate-collection.ts (string or { code }), default added if missing
function localeCode(l: string | { code: string }): string {
  return typeof l === 'string' ? l : l.code
}

function configuredLocales(config: Config): string[] {
  const list: Array<string | { code: string }> = config?.locales ?? []
  return list.length ? list.map(localeCode) : ['en']
}

function slugLocales(config: Config): SlugOptIn {
  const defaultLocale: string = config?.defaultLocale || 'en'
  return { locales: [...new Set([...configuredLocales(config), defaultLocale])], defaultLocale }
}

/**
 * Readable addresses (#5356): the field an opted-in collection fills its slug from on save —
 * `display.title`, else `title`. It must be translatable (a slug per language needs a title per
 * language), so `crouton config` refuses the collection before anything is written.
 */
export function resolveSlugTitleField(params: {
  config: Config
  plural: string
  collection: string
  display?: { title?: string | null } | null
}): string {
  const name = params.display?.title || 'title'
  if (!translatableFields(params.config, params.plural).includes(name)) {
    throw new Error(`Collection "${params.collection}": readable addresses fill the slug from the title field "${name}", which must be translatable (#5356)`)
  }
  return name
}

export function resolveSlugOptIn(params: {
  fields: SlugField[] | undefined
  config: Config
  plural: string
  collection: string
}): SlugOptIn | null {
  const field = findTranslatableSlug(params.fields, params.config, params.plural)
  if (!field) return null
  assertNotRequiredOrUnique(field, params.collection)
  return slugLocales(params.config)
}
