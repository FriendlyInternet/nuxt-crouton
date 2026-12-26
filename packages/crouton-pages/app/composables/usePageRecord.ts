/**
 * The page record behind the editor: load, state, save, delete (#2323, slice 2 of #1640).
 *
 * The editor component used to own all of this inline (~250 lines). It now owns the screen;
 * this owns the data. Every tab binds to `state`; the component decides when to `load()`
 * (its `pageId` watcher) and what to do with the result (collab seeding, notifications).
 *
 * Dependencies are injected so the composable runs in a unit test without Nuxt;
 * `usePageRecordDeps()` builds the real ones from the app's auto-imports.
 * Contract: `test/use-page-record.test.ts`.
 */
import { computed, readonly, ref } from 'vue'
import { buildPageSubmitData, type PageSubmitData } from '../utils/page-submit-data'
import { keepChangedPageData, withoutPublishedAt } from '../utils/page-submit-changes'
import { isPageSettingsUnsaved, newPageHasChanges, pickPageSettings, restorePageContent, restorePageSettings, type PageSettingsSnapshot } from '../utils/page-unsaved'

export interface PageRecordDeps {
  /** The page row for an id (list/ids endpoint unwrapped), or null when it does not exist. */
  fetchPage: (id: string) => Promise<Record<string, any> | null>
  create: (data: PageSubmitData) => Promise<any>
  /** Gets only what changed when the page was loaded with `translations` (#5691). */
  update: (id: string, data: Partial<PageSubmitData>) => Promise<any>
  deleteItems: (ids: string[]) => Promise<unknown>
  slugify: (text: string) => string
  /** Display name stamped on `updatedByUser` after a save (no re-fetch). */
  currentUserName: () => string
  /** Translated fallback for `loadError` when the failure carries no message. */
  loadFailedMessage?: () => string
}

export interface PageRecordOptions {
  pageId: () => string | null | undefined
  defaultParentId?: () => string | null | undefined
  /** Locale a flat API row (no `translations`) is filed under. */
  fallbackLocale: () => string
}

export interface PageSaveInput {
  showBlockEditor: boolean
  isRegularPage: boolean
  collabContent?: Record<string, unknown> | null
}

export type PageSaveResult =
  | { ok: true; page: Record<string, any> }
  | { ok: false; reason: 'title-required' | 'request-failed' }

export const PAGE_DEFAULTS = {
  pageType: 'pages:regular',
  config: {},
  status: 'draft',
  visibility: 'public',
  showInNavigation: true,
  layout: 'default',
  parentId: null,
  order: 0,
  translations: {},
  ogImage: '',
  robots: 'index',
} as const

type PageState = Record<string, any> & { id?: string | null }

/** A flat API row (no `translations` column) is filed under one locale. */
function translationsFromFlatRow(row: Record<string, any>, locale: string): Record<string, Record<string, string>> {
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

function hasTranslations(row: Record<string, any>): boolean {
  return !!row.translations && Object.keys(row.translations).length > 0
}

/** locale → saved content, from a record's translations (#4743). */
function contentByLocale(translations: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [loc, data] of Object.entries((translations ?? {}) as Record<string, { content?: unknown } | undefined>)) {
    out[loc] = data?.content ?? null
  }
  return out
}

export function usePageRecord(options: PageRecordOptions, deps: PageRecordDeps) {
  const state = ref<PageState>({ ...PAGE_DEFAULTS })
  const isLoading = ref(false)
  const isSaving = ref(false)
  const loadError = ref<string | null>(null)
  /** The last saved content per locale — the baseline "Not saved" compares the live copy to (#4743). */
  const savedByLocale = ref<Record<string, unknown>>({})
  /** The last saved Settings/SEO/toolbar fields, taken from `state` (#5009); null = no baseline (create mode). */
  const savedSettings = ref<PageSettingsSnapshot | null>(null)
  /** The server row has `translations`; a flat row (none) gets the full request on update (#5691). */
  const loadedWithTranslations = ref(false)
  /** What an untouched new page looks like (#5775) — read only by the leave rule; null in update mode. */
  const newPageBaseline = ref<PageSettingsSnapshot | null>(null)
  /** This new page was created by a save (#5775): the leave rule stops asking, whatever changed meanwhile. */
  const created = ref(false)
  const action = computed<'create' | 'update'>(() => (options.pageId() ? 'update' : 'create'))

  /** Create mode: back to the defaults, with the pre-filled parent if any. */
  function reset(): void {
    state.value = { ...PAGE_DEFAULTS, parentId: options.defaultParentId?.() ?? null }
    savedByLocale.value = {}
    savedSettings.value = null
    newPageBaseline.value = pickPageSettings(state.value)
    created.value = false
    loadedWithTranslations.value = false
    loadError.value = null
  }

  /** Update mode: fetch the page into `state`. Returns the raw row, or null on failure (see `loadError`). */
  async function load(id: string): Promise<Record<string, any> | null> {
    isLoading.value = true
    loadError.value = null
    try {
      newPageBaseline.value = null // update mode: the leave rule uses savedSettings
      const pageData = await deps.fetchPage(id)
      if (!pageData) throw new Error('Page not found')
      state.value = { ...PAGE_DEFAULTS, ...pageData }
      loadedWithTranslations.value = hasTranslations(pageData)
      if (!hasTranslations(pageData)) {
        state.value.translations = translationsFromFlatRow(pageData, options.fallbackLocale() || 'en')
      }
      savedByLocale.value = contentByLocale(state.value.translations)
      savedSettings.value = pickPageSettings(state.value)
      return pageData
    } catch (error: any) {
      loadError.value = error?.message || deps.loadFailedMessage?.() || 'Failed to load page'
      console.error('Failed to load page:', error)
      return null
    } finally {
      isLoading.value = false
    }
  }

  /** Only what differs from the last save, so a setting saved from another window is not undone (#5691). */
  function updateRequest(data: PageSubmitData, isRegularPage: boolean): Partial<PageSubmitData> {
    if (!loadedWithTranslations.value || !savedSettings.value) return withoutPublishedAt(data)
    return keepChangedPageData(data, savedSettings.value, { isRegularPage, slugify: deps.slugify })
  }

  /** Send an update for the loaded page, then reflect the save locally without a re-fetch. */
  async function sendUpdate(id: string, data: PageSubmitData, isRegularPage: boolean): Promise<any> {
    // From state, not the sent data (that carries a made-up slug and drops false flags), and
    // before the request, so an edit made while it is in flight still reads as unsaved (#5009).
    const settingsSnapshot = pickPageSettings(state.value)
    const saved = await deps.update(id, updateRequest(data, isRegularPage))
    loadedWithTranslations.value = true
    savedByLocale.value = contentByLocale(data.translations)
    savedSettings.value = settingsSnapshot
    state.value.updatedAt = Date.now()
    state.value.updatedByUser = { name: deps.currentUserName() }
    return saved
  }

  /**
   * Create the new page. No snapshot before the request (#5775): once it succeeds the leave
   * rule is false, so typing or the auto-slug during the request cannot keep it dirty and lead
   * to a second create. A failed create leaves `created` false.
   */
  async function sendCreate(data: PageSubmitData): Promise<any> {
    const saved = await deps.create(data)
    created.value = true
    return saved
  }

  /** Create, or update when the page has an id; nothing is sent in update mode without one. */
  function send(data: PageSubmitData, isRegularPage: boolean): Promise<any> {
    if (action.value === 'create') return sendCreate(data)
    const id = state.value.id
    return id ? sendUpdate(id, data, isRegularPage) : Promise.resolve(undefined)
  }

  /** Build the payload (pure, tested) and send it; create or update by mode. */
  async function save(input: PageSaveInput): Promise<PageSaveResult> {
    const built = buildPageSubmitData({ state: state.value, ...input }, { slugify: deps.slugify })
    if (!built.ok) return { ok: false, reason: built.reason }

    isSaving.value = true
    try {
      const saved = await send(built.data, input.isRegularPage)
      return { ok: true, page: saved || built.data }
    } catch (error) {
      console.error('Form submission failed:', error)
      return { ok: false, reason: 'request-failed' }
    } finally {
      isSaving.value = false
    }
  }

  /** The last saved content of one locale (null when it has none). */
  function savedContent(locale: string): unknown {
    return savedByLocale.value[locale] ?? null
  }

  /** True when a Settings/SEO/toolbar field differs from the last save (#5009). */
  const isSettingsUnsaved = computed(() => isPageSettingsUnsaved(state.value, savedSettings.value))

  /** A new page, not yet created, differs from its untouched baseline — leaving it asks (#5775). */
  const isNewPageChanged = computed(() => action.value === 'create' && !created.value && newPageHasChanges(state.value, newPageBaseline.value))

  /** Put every Settings/SEO/toolbar field back to the last save (all locales); no-op without a baseline. */
  function restoreSettings(): void {
    if (savedSettings.value) restorePageSettings(state.value, savedSettings.value)
  }

  /** Put every locale's content back to the last save (#5669); a locale with none saved loses its `content`. */
  function restoreContent(): void {
    if (!state.value.translations || typeof state.value.translations !== 'object') state.value.translations = {}
    restorePageContent(state.value.translations, savedByLocale.value)
  }

  /** Delete the loaded page; returns its id, or null when there is nothing to delete. */
  async function remove(): Promise<string | null> {
    const id = state.value.id
    if (!id) return null
    await deps.deleteItems([id])
    return id
  }

  return {
    state, action, isLoading, isSaving, loadError, reset, load, save, remove, savedContent,
    isSettingsUnsaved, isNewPageChanged, restoreSettings, restoreContent,
    /** The last saved content per locale — the baseline of "not saved" without co-editing (#5669). */
    savedContents: readonly(savedByLocale),
    /** The last saved settings snapshot — the History card lists what differs from it (#5025). */
    savedSettings: readonly(savedSettings),
  }
}

/** The list/ids endpoint answers `{ items }`, a bare array, or one row — take the first row. */
export function firstRow(response: any): Record<string, any> | null {
  const rows = response?.items ?? response
  return (Array.isArray(rows) ? rows[0] : rows) ?? null
}

/**
 * The real dependencies, from the app's auto-imports. Called from the editor component
 * (a Nuxt context); never from a unit test.
 */
export function usePageRecordDeps(currentUserName: () => string): PageRecordDeps {
  const { t } = useT()
  const { create, update, deleteItems } = useCollectionMutation('pagesPages')
  const apiPath = useCollections().getConfig('pagesPages')?.apiPath || 'pages-pages'
  const { getTeamId } = useTeamContext()
  return {
    async fetchPage(id) {
      const teamId = getTeamId()
      if (!teamId) throw new Error('Team context required')
      return firstRow(await $fetch<any>(`/api/teams/${teamId}/${apiPath}`, { method: 'GET', query: { ids: id }, credentials: 'include' }))
    },
    create,
    update,
    deleteItems,
    slugify,
    currentUserName,
    loadFailedMessage: () => t('pages.errors.loadFailed'),
  }
}
