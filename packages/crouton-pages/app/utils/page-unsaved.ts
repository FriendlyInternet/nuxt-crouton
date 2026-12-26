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

/** undefined, null and '' are the same "no value". */
const NO_VALUES: unknown[] = [undefined, null, '']
const isNoValue = (v: unknown) => NO_VALUES.includes(v)
const normValue = (v: unknown) => (isNoValue(v) ? null : v)

const NOT_JSON = Symbol('not-json')
/** A string parsed as JSON (NOT_JSON when it isn't), anything else as is. */
function parseJson(v: unknown): unknown {
  if (typeof v !== 'string') return v
  try { return JSON.parse(v) }
  catch { return NOT_JSON }
}

/** True for content that is not a TipTap doc (plain text, HTML, a non-doc JSON); false for no value or a doc (#5013). */
export function isNonDocValue(v: unknown): boolean {
  if (isNoValue(v)) return false
  const parsed = parseJson(v)
  return parsed === NOT_JSON || !isDoc(parsed)
}

/**
 * Content compared by meaning, so the live doc's spelling doesn't count; non-doc text
 * (stored HTML) falls back to a plain compare (#5013). Moved here from the server's
 * `page-content-save.ts` so the editor uses the same rule (#5669).
 */
export function contentChanged(a: unknown, b: unknown): boolean {
  if (isNonDocValue(a) || isNonDocValue(b)) return normValue(a) !== normValue(b)
  return isLiveContentUnsaved(b, a)
}

/*
 * Content half of "Not saved" per language (#5669). With co-editing it is the live copy of
 * the editing locale (#4743, unchanged). Without co-editing (`collabLocalizedContent` null)
 * every language's `translations[loc].content` is compared with its saved content, because
 * Save writes all languages.
 */
export interface UnsavedContentInput {
  /** The site has live co-editing installed (`collabLocalizedContent` not null). */
  coEditing: boolean
  /** The live copy, when connected. */
  live: { getContentJson: (locale: string) => unknown } | null | undefined
  editingLocale: string
  translations: Record<string, { content?: unknown } | null | undefined> | null | undefined
  /** The last saved content per locale. */
  saved: Record<string, unknown> | null | undefined
}

/** The languages whose content is unsaved (sorted); `[]` when everything is saved. */
export function unsavedContentLocales(input: UnsavedContentInput): string[] {
  const saved = input.saved ?? {}
  return input.coEditing
    ? liveUnsavedLocales(input.live, input.editingLocale, saved)
    : stateUnsavedLocales(input.translations ?? {}, saved)
}

/** With co-editing: the editing locale when its live copy differs; nothing without a live copy. */
function liveUnsavedLocales(live: UnsavedContentInput['live'], loc: string, saved: Record<string, unknown>): string[] {
  if (!live) return []
  return isLiveContentUnsaved(live.getContentJson(loc), saved[loc]) ? [loc] : []
}

/** Without co-editing: every locale whose state content differs from the saved one (sorted). */
function stateUnsavedLocales(translations: NonNullable<UnsavedContentInput['translations']>, saved: Record<string, unknown>): string[] {
  const locales = [...new Set([...Object.keys(translations), ...Object.keys(saved)])].sort()
  return locales.filter(loc => contentChanged(saved[loc], translations[loc]?.content))
}

/**
 * Put back every language's content from the last save (#5669): a plain copy of
 * `saved[loc]`, or no `content` key when nothing was saved for that language.
 */
export function restorePageContent(translations: Record<string, any>, saved: Record<string, unknown>): void {
  const locales = new Set([...Object.keys(translations), ...Object.keys(saved)])
  for (const loc of locales) restoreLocaleContent(translations, loc, saved[loc])
}

/** One locale: the saved content as a plain copy, or no `content` key when none was saved. */
function restoreLocaleContent(translations: Record<string, any>, loc: string, value: unknown): void {
  if (value === null || value === undefined) {
    if (isObject(translations[loc])) delete translations[loc].content
    return
  }
  translations[loc] = { ...objectOrEmpty(translations[loc]), content: plainCopy(value) }
}

/** A flat API row (no `translations` column) is filed under one locale (moved from `usePageRecord`, #5798). */
export function translationsFromFlatRow(row: Record<string, any>, locale: string): Record<string, Record<string, string>> {
  const pick = (key: string) => row[key] || ''
  return {
    [locale]: {
      title: pick('title'),
      slug: pick('slug'),
      seoTitle: pick('seoTitle'),
      seoDescription: pick('seoDescription'),
      content: pick('content'),
    },
  }
}

/** locale → saved content, from a record's translations (#4743). */
export function contentByLocale(translations: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(objectOrEmpty(translations)).map(([loc, data]) => [loc, savedContent(data)]))
}

/** A translation's content, or null when it has none. */
function savedContent(data: unknown): unknown {
  return isObject(data) ? data.content ?? null : null
}

/** A row's translations: its `translations` when non-empty, else its flat columns filed under `defaultLocale` (#5798). */
export function rowTranslations(row: Record<string, any>, defaultLocale: string): Record<string, any> {
  const tr = parse(row.translations)
  return isObject(tr) && Object.keys(tr).length > 0 ? tr : translationsFromFlatRow(row, defaultLocale)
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
 * With `contentLocales` (#5669) there is one content entry per listed locale instead, and
 * `contentUnsaved` / `editingLocale` no longer decide which.
 */
export function listPageUnsavedChanges(
  state: Record<string, unknown>,
  saved: PageSettingsSnapshot | null | undefined,
  contentUnsaved: boolean,
  editingLocale: string,
  restoredVersion?: { locale: string, createdAt: string | number } | null,
  contentLocales?: string[],
): PageUnsavedChange[] {
  const out = saved ? settingsChanges(pickPageSettings(state), saved) : []
  if (contentLocales) out.push(...contentLocales.map(loc => contentChange(loc, restoredVersion)))
  else if (contentUnsaved) out.push(contentChange(editingLocale, restoredVersion))
  return out
}

/** The content entry; named "restored" only when the restored copy is of this locale (#5070). */
function contentChange(locale: string, restoredVersion?: { locale: string, createdAt: string | number } | null): PageUnsavedChange {
  const entry: PageUnsavedChange = { field: 'content', locale }
  return restoredVersion?.locale === locale ? { ...entry, restoredAt: restoredVersion.createdAt } : entry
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

/*
 * Leave guard in the workspace (#5740): when leaving the shown page asks first, and how
 * « + » under a parent waits for that answer.
 */

export interface PageLeaveInput {
  /** A new page (create mode): asks only when `newPageChanged` (#5775) */
  isNew: boolean
  /** A new page differs from its untouched baseline (`newPageHasChanges`) and was not created yet */
  newPageChanged?: boolean
  /** A Settings / SEO / title / slug field differs from the last save */
  settingsUnsaved: boolean
  /** The text differs from the last save */
  contentUnsaved: boolean
  /** The site has live co-editing: the text is shared with the room, so it doesn't count */
  coEditing: boolean
}

/**
 * Leaving this page should ask: a new page once anything was typed (co-editing ignored, #5775);
 * a saved page with unsaved settings, or unsaved text without co-editing.
 */
export function pageLeaveHasChanges(input: PageLeaveInput): boolean {
  return input.isNew
    ? !!input.newPageChanged
    : (input.settingsUnsaved || (!input.coEditing && input.contentUnsaved))
}

/**
 * A new page differs from what it looked like untouched (#5775): a settings / title / slug /
 * SEO field differs from `baseline`, or any language has text. On every site — a new page has
 * no live room yet, so its text only lives in `state`. An empty TipTap doc counts as no text.
 */
export function newPageHasChanges(state: Record<string, any>, baseline: PageSettingsSnapshot | null | undefined): boolean {
  if (isPageSettingsUnsaved(state, baseline)) return true
  return unsavedContentLocales({ coEditing: false, live: null, editingLocale: '', translations: state.translations, saved: {} }).length > 0
}

/**
 * Whether the editor emits `save` after a successful submit (#5775): not when the leave
 * guard's « Enregistrer et continuer » created a new page — the person goes where they tapped,
 * so the layout must not open the new page. The Save button, and any saved page, still emit.
 */
export function emitsSaveAfterSubmit(input: { fromLeaveGuard: boolean, isNew: boolean }): boolean {
  return !(input.fromLeaveGuard && input.isNew)
}

/** Run the leave guard's submit with the flag set while it runs; cleared after, also on a throw (#5775). */
export async function submitForLeave(deps: { setFlag: (value: boolean) => void, submit: () => Promise<unknown> | unknown }): Promise<void> {
  deps.setFlag(true)
  try {
    await deps.submit()
  } finally {
    deps.setFlag(false)
  }
}

/** The grey new-page row goes when the layout leaves create mode (#5775); staying in create keeps it. */
export function ghostRowCleared(prevMode: string | null | undefined, nextMode: string | null | undefined): boolean {
  return prevMode === 'create' && nextMode !== 'create'
}

export interface CreatePageUnderDeps {
  /** Sets the parent the new page gets (read by the editor when it mounts) */
  setParent: (parentId: string | null) => void
  /** Asks the layout to open a new page; resolves whether it did */
  create: () => Promise<boolean | undefined> | boolean | undefined
  /** Shows the grey placeholder row under the parent */
  setGhost: (parentId: string | null) => void
}

/** « + » under `parentId`: the parent is set before `create()`, the grey row only once it opened. */
export async function createPageUnder(parentId: string | null, deps: CreatePageUnderDeps): Promise<boolean> {
  deps.setParent(parentId)
  const ok = (await deps.create()) ?? false
  if (ok) deps.setGhost(parentId)
  return ok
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
