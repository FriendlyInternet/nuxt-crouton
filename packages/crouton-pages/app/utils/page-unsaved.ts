/**
 * "Not saved" for the page editor (#4743): does the live collab copy of a locale
 * differ from the saved `translations[locale].content`?
 *
 * Pure. Both sides go through `canonicalTiptap`, which reduces content to the
 * shape the live doc gives back (`yFragmentToTiptap` in crouton-collab), so a
 * page saved before collab, or created by Claude's `create_page` from raw
 * blocks, does not read as unsaved the moment it opens. Contract:
 * `test/page-unsaved.test.ts`.
 */

type Json = Record<string, unknown>

interface CanonicalMark { type: string, attrs?: Json }
interface CanonicalNode {
  type: string
  attrs?: Json
  content?: CanonicalNode[]
  text?: string
  marks?: CanonicalMark[]
}

function isObject(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function nonEmpty<T>(list: T[]): T[] | undefined {
  return list.length > 0 ? list : undefined
}

/** Set `key` on `base` only when `value` is defined. */
function withOptional<T extends object>(base: T, key: string, value: unknown): T {
  if (value !== undefined) (base as Json)[key] = value
  return base
}

/** Attributes without null/undefined values; undefined when nothing is left. */
function cleanAttrs(attrs: unknown): Json | undefined {
  if (!isObject(attrs)) return undefined
  const kept = Object.entries(attrs).filter(([, v]) => v !== null && v !== undefined)
  return kept.length > 0 ? Object.fromEntries(kept) : undefined
}

function isMark(mark: unknown): mark is Json {
  return isObject(mark) && typeof mark.type === 'string'
}

function canonicalMark(mark: Json): CanonicalMark {
  return withOptional({ type: mark.type as string }, 'attrs', cleanAttrs(mark.attrs))
}

function canonicalMarks(marks: unknown): CanonicalMark[] | undefined {
  if (!Array.isArray(marks)) return undefined
  // The live doc keeps marks as an object keyed by type, so order carries no meaning
  return nonEmpty(marks.filter(isMark).map(canonicalMark).sort((a, b) => a.type.localeCompare(b.type)))
}

function isNamedNode(node: unknown): node is Json & { type: string } {
  return isObject(node) && typeof node.type === 'string' && node.type !== ''
}

function canonicalText(node: Json): CanonicalNode | null {
  if (typeof node.text !== 'string' || node.text.length === 0) return null
  return withOptional({ type: 'text', text: node.text }, 'marks', canonicalMarks(node.marks))
}

function canonicalElement(node: Json & { type: string }): CanonicalNode {
  const out = withOptional<CanonicalNode>({ type: node.type }, 'attrs', cleanAttrs(node.attrs))
  return withOptional(out, 'content', canonicalChildren(node.content))
}

function canonicalNode(node: unknown): CanonicalNode | null {
  if (!isNamedNode(node)) return null
  return node.type === 'text' ? canonicalText(node) : canonicalElement(node)
}

/** Two text nodes with the same marks — the live doc holds them as one run. */
function isSameTextRun(prev: CanonicalNode, node: CanonicalNode): boolean {
  return prev.type === 'text' && node.type === 'text' && stableStringify(prev.marks) === stableStringify(node.marks)
}

function pushMerged(out: CanonicalNode[], node: CanonicalNode): void {
  const prev = out[out.length - 1]
  if (prev && isSameTextRun(prev, node)) {
    prev.text = `${prev.text}${node.text}`
    return
  }
  out.push(node)
}

/** Children: empty text dropped, adjacent text runs with the same marks merged. */
function canonicalChildren(content: unknown): CanonicalNode[] | undefined {
  if (!Array.isArray(content)) return undefined
  const out: CanonicalNode[] = []
  for (const child of content) {
    const node = canonicalNode(child)
    if (node) pushMerged(out, node)
  }
  return nonEmpty(out)
}

/** A JSON string is parsed (unparseable or empty → null); anything else is returned as is. */
function parse(doc: unknown): unknown {
  if (typeof doc !== 'string') return doc
  try {
    return JSON.parse(doc)
  } catch {
    return null
  }
}

/** One paragraph with nothing in it is TipTap's empty page (same rule as `hasFragmentContent`). */
function isOnlyEmptyParagraph(content: CanonicalNode[]): boolean {
  return content.length === 1 && content[0]!.type === 'paragraph' && !content[0]!.content
}

function isDoc(value: unknown): value is Json {
  return isObject(value) && value.type === 'doc'
}

function isEmptyParagraph(node: CanonicalNode | undefined): boolean {
  return !!node && node.type === 'paragraph' && !node.content
}

/**
 * Without ONE empty paragraph at the very end (#5660): the editor always adds one after a
 * last block that isn't a paragraph (a list, an image), so the live copy has it and the
 * saved text may not. Only the last one, and only when other blocks precede it.
 */
function withoutTrailingEmptyParagraph(content: CanonicalNode[]): CanonicalNode[] {
  return content.length > 1 && isEmptyParagraph(content[content.length - 1]) ? content.slice(0, -1) : content
}

/** The doc's real blocks, or undefined for a non-doc or an empty page. */
function docContent(value: unknown): CanonicalNode[] | undefined {
  if (!isDoc(value)) return undefined
  const content = canonicalChildren(value.content)
  return content && !isOnlyEmptyParagraph(content) ? withoutTrailingEmptyParagraph(content) : undefined
}

/** Content (a TipTap doc, its JSON string, or null) in the shape the live doc returns. */
export function canonicalTiptap(doc: unknown): CanonicalNode {
  const content = docContent(parse(doc))
  return content ? { type: 'doc', content } : { type: 'doc' }
}

function sortKeys(_key: string, value: unknown): unknown {
  if (!isObject(value)) return value
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]]))
}

/** JSON with object keys sorted, so key order never makes two equal docs differ. */
export function stableStringify(value: unknown): string {
  return value === undefined ? 'undefined' : JSON.stringify(value, sortKeys)
}

/** True when the live content of a locale differs from its saved content. */
export function isLiveContentUnsaved(live: unknown, saved: unknown): boolean {
  return stableStringify(canonicalTiptap(live)) !== stableStringify(canonicalTiptap(saved))
}

/*
 * Settings half of "Not saved" (#5009): the Settings / SEO / toolbar fields write straight
 * into the page state, so the editor keeps a snapshot of them (taken from state on load and
 * after a save) and compares. Content is NOT part of it — that is the live-copy compare above.
 */

/** Per-locale fields the Settings and SEO tabs edit. */
export const PAGE_SETTINGS_LOCALE_FIELDS = ['title', 'slug', 'seoTitle', 'seoDescription'] as const
/** Page-wide fields the Settings / SEO tabs and the toolbar edit. */
export const PAGE_SETTINGS_FIELDS = ['pageType', 'parentId', 'showInNavigation', 'layout', 'ogImage', 'robots', 'status', 'visibility'] as const

/**
 * Editor defaults stored in `config` (#5607): a key holding its default compares equal to a
 * missing one. Mirrors `configField('sortOrder', 'asc')` in `Editor/ContentBinderConfig.vue`.
 */
const PAGE_CONFIG_DEFAULTS: Record<string, unknown> = { sortOrder: 'asc' }

/**
 * Field → i18n label key for the unsaved card (#5025, #5607). Config keys listed here get
 * their own entry; any other changed config key is one `{ field: 'config' }` entry.
 * Fields without an entry use `pages.fields.<field>`.
 */
export const PAGE_UNSAVED_FIELD_LABELS: Record<string, string> = {
  parentId: 'pages.fields.parent',
  hideNav: 'pages.editor.chromeHideNav',
  hideAuthControls: 'pages.editor.chromeHideAuth',
  collection: 'pages.editor.binder.bindCollection',
  sortField: 'pages.editor.binder.sortField',
  sortOrder: 'pages.editor.binder.sortOrder',
  groupBy: 'pages.editor.binder.groupBy',
  filter: 'pages.editor.binder.itemsShown',
  headerMedia: 'pages.editor.chromeHeaderMedia',
  itemId: 'pages.editor.item',
  config: 'pages.editor.pageSettings',
}

/** The i18n key that labels an unsaved field. */
export function pageUnsavedFieldLabelKey(field: string): string {
  return PAGE_UNSAVED_FIELD_LABELS[field] ?? `pages.fields.${field}`
}

/** Config keys with their own label: the label map minus page fields and the `config` catch-all. */
const NAMED_CONFIG_KEYS = new Set(Object.keys(PAGE_UNSAVED_FIELD_LABELS)
  .filter(key => key !== 'config' && !(PAGE_SETTINGS_FIELDS as readonly string[]).includes(key)))

export interface PageSettingsSnapshot {
  fields: Record<string, unknown>
  config: Record<string, unknown>
  translations: Record<string, Record<string, unknown>>
}

/** A plain deep copy (state is a Vue proxy, so no structuredClone). */
function plainCopy(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function pickKeys(source: unknown, keys: readonly string[]): Record<string, unknown> {
  const src = isObject(source) ? source : {}
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = plainCopy(src[key])
  return out
}

/** The page's whole `config` as a plain copy; a JSON string is parsed, a non-object is `{}`. */
function configObject(config: unknown): Record<string, unknown> {
  const value = parse(config)
  return isObject(value) ? plainCopy(value) as Record<string, unknown> : {}
}

/** The listed settings and the whole config of a page state, as a plain deep-copied snapshot (no content). */
export function pickPageSettings(state: Record<string, unknown>): PageSettingsSnapshot {
  const translations: Record<string, Record<string, unknown>> = {}
  const tr = isObject(state.translations) ? state.translations : {}
  for (const [loc, data] of Object.entries(tr)) translations[loc] = pickKeys(data, PAGE_SETTINGS_LOCALE_FIELDS)
  return {
    fields: pickKeys(state, PAGE_SETTINGS_FIELDS),
    config: configObject(state.config),
    translations,
  }
}

/** undefined / null / '' / missing are one empty value. */
function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

/** Only the non-empty entries, so empty and missing compare equal. */
function compact(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([, v]) => !isEmptyValue(v)))
}

/** A config value that counts as unset: missing/null/''/false, or the editor default for `key`. */
function isEmptyConfigValue(key: string, value: unknown): boolean {
  return isEmptyFlag(value) || (key in PAGE_CONFIG_DEFAULTS && stableStringify(value) === stableStringify(PAGE_CONFIG_DEFAULTS[key]))
}

/** Config without its unset entries, so empty, missing and default compare equal. */
function compactConfig(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([k, v]) => !isEmptyConfigValue(k, v)))
}

function normalizedSettings(snapshot: PageSettingsSnapshot): unknown {
  const translations: Record<string, Record<string, unknown>> = {}
  for (const [loc, data] of Object.entries(snapshot.translations)) {
    const kept = compact(data)
    if (Object.keys(kept).length > 0) translations[loc] = kept
  }
  return { fields: compact(snapshot.fields), config: compactConfig(snapshot.config), translations }
}

/** True when a listed settings field of `state` differs from the snapshot; false with no snapshot. */
export function isPageSettingsUnsaved(state: Record<string, unknown>, saved: PageSettingsSnapshot | null | undefined): boolean {
  if (!saved) return false
  return stableStringify(normalizedSettings(pickPageSettings(state))) !== stableStringify(normalizedSettings(saved))
}

/*
 * What is unsaved, field by field (#5025) — the list the History panel's "unsaved changes"
 * card shows. Same fields and empty rules as `isPageSettingsUnsaved`, so the list is empty
 * exactly when that is false and the content is saved.
 */

/**
 * One unsaved field; `locale` for per-locale fields, `from`/`to` for title, slug and SEO title.
 * `restoredAt` on a content entry: the unsaved text came from History's « Restaurer cette
 * version » of that date (#5070).
 */
export interface PageUnsavedChange {
  field: string
  locale?: string
  from?: string
  to?: string
  restoredAt?: string | number
}

/** Fields whose old → new value the card shows. */
const PAGE_UNSAVED_DIFF_FIELDS: readonly string[] = ['title', 'slug', 'seoTitle']

function isEmptyFlag(value: unknown): boolean {
  return isEmptyValue(value) || value === false
}

/** Equal when both are empty (by `isEmpty`) or serialise the same. */
function sameValue(a: unknown, b: unknown, isEmpty: (v: unknown) => boolean = isEmptyValue): boolean {
  return (isEmpty(a) && isEmpty(b)) || stableStringify(a) === stableStringify(b)
}

/** `{ field }` for each key of `keys` whose value differs between the two records. */
function changedKeys(keys: readonly string[], current: Record<string, unknown>, saved: Record<string, unknown>): PageUnsavedChange[] {
  return keys.filter(field => !sameValue(current[field], saved[field])).map(field => ({ field }))
}

function settingsChanges(current: PageSettingsSnapshot, saved: PageSettingsSnapshot): PageUnsavedChange[] {
  const locales = [...new Set([...Object.keys(current.translations), ...Object.keys(saved.translations)])].sort()
  return [
    ...changedKeys(PAGE_SETTINGS_FIELDS, current.fields, saved.fields),
    ...configChanges(current.config, saved.config),
    ...locales.flatMap(loc => localeChanges(loc, current.translations[loc] ?? {}, saved.translations[loc] ?? {})),
  ]
}

/**
 * Changed config keys: `{ field: key }` for each named key (sorted), then ONE
 * `{ field: 'config' }` when any other key changed. Same empty rules as the compare.
 */
function configChanges(current: Record<string, unknown>, saved: Record<string, unknown>): PageUnsavedChange[] {
  const keys = [...new Set([...Object.keys(current), ...Object.keys(saved)])].sort()
  const changed = keys.filter(key => !sameValue(current[key], saved[key], v => isEmptyConfigValue(key, v)))
  const named = changed.filter(key => NAMED_CONFIG_KEYS.has(key)).map(field => ({ field }))
  return changed.some(key => !NAMED_CONFIG_KEYS.has(key)) ? [...named, { field: 'config' }] : named
}

function asText(value: unknown): string {
  return isEmptyValue(value) ? '' : String(value)
}

function localeChange(field: string, loc: string, current: Record<string, unknown>, saved: Record<string, unknown>): PageUnsavedChange {
  if (!PAGE_UNSAVED_DIFF_FIELDS.includes(field)) return { field, locale: loc }
  return { field, locale: loc, from: asText(saved[field]), to: asText(current[field]) }
}

function localeChanges(loc: string, current: Record<string, unknown>, saved: Record<string, unknown>): PageUnsavedChange[] {
  return changedKeys(PAGE_SETTINGS_LOCALE_FIELDS, current, saved)
    .map(({ field }) => localeChange(field, loc, current, saved))
}

/**
 * The unsaved changes of a page: page-wide fields, then config keys, then per-locale fields
 * (locales sorted), then `{ field: 'content', locale: editingLocale }` when the content is
 * unsaved. With no snapshot (create mode) only the content entry can appear. When
 * `restoredVersion` is of the editing locale, the content entry carries its `restoredAt` (#5070).
 */
export function listPageUnsavedChanges(
  state: Record<string, unknown>,
  saved: PageSettingsSnapshot | null | undefined,
  contentUnsaved: boolean,
  editingLocale: string,
  restoredVersion?: { locale: string, createdAt: string | number } | null,
): PageUnsavedChange[] {
  const out = saved ? settingsChanges(pickPageSettings(state), saved) : []
  if (contentUnsaved) out.push(contentChange(editingLocale, restoredVersion))
  return out
}

/** The content entry; named "restored" only when the restored copy is of this locale (#5070). */
function contentChange(editingLocale: string, restoredVersion?: { locale: string, createdAt: string | number } | null): PageUnsavedChange {
  const entry: PageUnsavedChange = { field: 'content', locale: editingLocale }
  return restoredVersion?.locale === editingLocale ? { ...entry, restoredAt: restoredVersion.createdAt } : entry
}

/**
 * Write every listed settings field back from the snapshot onto `state` (all locales).
 * `config` becomes a fresh copy of the saved one (keys added since are gone, #5607).
 * A locale added since has its listed fields cleared; content stays.
 */
export function restorePageSettings(state: Record<string, any>, saved: PageSettingsSnapshot): void {
  for (const key of PAGE_SETTINGS_FIELDS) state[key] = plainCopy(saved.fields[key])
  state.config = configObject(saved.config)
  state.translations = restoreTranslations(objectOrEmpty(state.translations), saved.translations)
}

/** Put the listed per-locale fields back for every locale (a locale added since is cleared); content stays. */
function restoreTranslations(translations: Json, saved: PageSettingsSnapshot['translations']): Json {
  const locales = new Set([...Object.keys(translations), ...Object.keys(saved)])
  for (const loc of locales) {
    translations[loc] = restoreKeys(objectOrEmpty(translations[loc]), saved[loc] ?? {}, PAGE_SETTINGS_LOCALE_FIELDS)
  }
  return translations
}

function objectOrEmpty(value: unknown): Json {
  return isObject(value) ? value : {}
}

/** Copy `keys` from `source` onto `target` (a missing source key is removed); returns `target`. */
function restoreKeys(target: Json, source: Json, keys: readonly string[]): Json {
  for (const key of keys) {
    const value = plainCopy(source[key])
    if (value === undefined) delete target[key]
    else target[key] = value
  }
  return target
}
