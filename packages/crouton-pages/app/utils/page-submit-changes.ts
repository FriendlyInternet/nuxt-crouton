/**
 * Only what changed (#5691): the update request the page editor sends, minus every setting
 * that still equals the last save.
 *
 * Pure: the built request (`buildPageSubmitData`) and the last saved settings snapshot in,
 * a smaller request out; `data` is not changed. The server keeps fields a PATCH leaves out
 * and merges languages field by field, so leaving an untouched setting out means a save can
 * no longer write back a value another window saved in the meantime.
 *
 * Rules: text (`content`) always goes out; `publishedAt` never does; a per-language field goes
 * out when it differs from the snapshot, and a flat copy (title/slug/SEO) only when its
 * main-language field does; page-wide fields one by one; `config` as one setting. A slug the
 * builder made up from the unchanged title counts as unchanged. Contract:
 * `test/use-page-record.test.ts` ("save sends only what changed").
 */
import { regularPageConfig, type PageSubmitData } from './page-submit-data'
import { PAGE_SETTINGS_FIELDS, PAGE_SETTINGS_LOCALE_FIELDS, stableStringify, type PageSettingsSnapshot } from './page-unsaved'

export interface KeepChangedOptions {
  /** The builder filters a regular page's config, so the saved config is filtered the same way. */
  isRegularPage: boolean
  /** The same slugify the builder used, to spot a slug made up from the saved title. */
  slugify: (text: string) => string
}

type Translation = PageSubmitData['translations'][string]
type Saved = Record<string, unknown> | undefined
type Out = Record<string, unknown>

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

function same(a: unknown, b: unknown): boolean {
  return (isEmpty(a) && isEmpty(b)) || stableStringify(a) === stableStringify(b)
}

function parseJson(value: string): unknown {
  try { return JSON.parse(value) } catch { return null }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** A config as a comparable object: a JSON string is parsed; null/missing/non-object is `{}`. */
function configValue(config: unknown): Record<string, unknown> {
  const value = typeof config === 'string' ? parseJson(config) : config
  return isPlainObject(value) ? value : {}
}

/** The built slug equals the one the builder would make from the saved title, with no saved slug. */
function isMadeUpSlug(slug: unknown, saved: Saved, slugify: (t: string) => string): boolean {
  if (!saved || !isEmpty(saved.slug) || isEmpty(saved.title)) return false
  return slug === slugify(String(saved.title))
}

function fieldChanged(field: string, value: unknown, saved: Saved, slugify: (t: string) => string): boolean {
  if (same(value, saved?.[field])) return false
  return !(field === 'slug' && isMadeUpSlug(value, saved, slugify))
}

function changedTranslation(entry: Translation, saved: Saved, slugify: (t: string) => string): Out {
  const out: Out = entry.content !== undefined ? { content: entry.content } : {}
  for (const field of PAGE_SETTINGS_LOCALE_FIELDS) {
    if (fieldChanged(field, entry[field], saved, slugify)) out[field] = entry[field]
  }
  return out
}

function changedTranslations(data: PageSubmitData, saved: PageSettingsSnapshot, slugify: (t: string) => string): PageSubmitData['translations'] {
  const out: PageSubmitData['translations'] = {}
  for (const [loc, entry] of Object.entries(data.translations)) {
    const kept = changedTranslation(entry, saved.translations[loc], slugify)
    if (Object.keys(kept).length > 0) out[loc] = kept as Translation
  }
  return out
}

/** What went out for the main (first) language of the built request. */
function mainLocaleSent(data: PageSubmitData, translations: PageSubmitData['translations']): Translation {
  const mainLocale = Object.keys(data.translations)[0]
  return (mainLocale && translations[mainLocale]) || {}
}

/** Flat title/slug/SEO copies follow their main-language field; flat content always goes. */
function addFlatCopies(out: Out, data: PageSubmitData, translations: PageSubmitData['translations']): void {
  const mainSent = mainLocaleSent(data, translations)
  for (const field of PAGE_SETTINGS_LOCALE_FIELDS) {
    if (field in mainSent) out[field] = data[field]
  }
  out.content = data.content
}

function addChangedFields(out: Out, data: PageSubmitData, saved: PageSettingsSnapshot): void {
  for (const key of PAGE_SETTINGS_FIELDS) {
    if (!same(data[key], saved.fields[key])) out[key] = data[key]
  }
}

function addChangedConfig(out: Out, data: PageSubmitData, saved: PageSettingsSnapshot, isRegularPage: boolean): void {
  const savedConfig = isRegularPage ? regularPageConfig(saved.config) : saved.config
  if (stableStringify(configValue(data.config)) !== stableStringify(configValue(savedConfig))) out.config = data.config
}

export function keepChangedPageData(
  data: PageSubmitData,
  saved: PageSettingsSnapshot,
  opts: KeepChangedOptions,
): Partial<PageSubmitData> {
  const translations = changedTranslations(data, saved, opts.slugify)
  const out: Out = { translations }
  addFlatCopies(out, data, translations)
  addChangedFields(out, data, saved)
  addChangedConfig(out, data, saved, opts.isRegularPage)
  return out as Partial<PageSubmitData>
}

/** The full request without `publishedAt` — an update never sends it (#5691). */
export function withoutPublishedAt(data: PageSubmitData): Partial<PageSubmitData> {
  const { publishedAt: _publishedAt, ...rest } = data
  return rest
}
