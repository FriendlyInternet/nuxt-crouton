<script setup lang="ts">
import { usePageRecord, usePageRecordDeps } from '../../composables/usePageRecord'
import { useLiveCopy } from '../../composables/useLiveCopy'
import { canRestorePage, throwAwayAction } from '../../utils/live-copy'
import { buildEditorFallbackPath } from '../../utils/page-path'
import { defaultEditorTab, editorTabOrder, type EditorTabId } from '../../utils/editor-tabs'
import { emitsSaveAfterSubmit, listPageUnsavedChanges, pageLeaveHasChanges, submitForLeave, unsavedContentLocales } from '../../utils/page-unsaved'
import { livePagePreview } from '../../utils/page-preview'
import { historyLineChanges } from '../../utils/page-history'
import { collabContentForSave, planLiveCopyFill, savedForCompare } from '../../utils/live-copy-html'
import { discardLiveContent } from '../../utils/page-reset'
import type { Schema } from '@tiptap/pm/model'
import { createReusableTemplate } from '@vueuse/core'
import { isVersionAlreadySaved, parseVersionContent, restorePageVersion, type KeptVersion, type RestoreConfirmState, type RestoredVersion } from '../../utils/page-restore'
/**
 * Workspace Editor - Inline Page Editor
 *
 * Renders the page form inline (not in slideover) for the workspace view.
 * Handles loading page data, saving, and emitting events.
 *
 * @example
 * <CroutonPagesWorkspaceEditor
 *   :page-id="selectedPageId"
 *   @save="handleSave"
 *   @delete="handleDelete"
 * />
 */

interface Props {
  /** Page ID to edit (null for create mode) */
  pageId?: string | null
  /** Default parent ID for new pages (pre-fills parentId in create mode) */
  defaultParentId?: string | null
  /** Show a close button in the header (used by InlineEditor) */
  showClose?: boolean
  /** Show a leading back arrow in the toolbar (mobile workspace slideover) */
  showBack?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  pageId: null,
  defaultParentId: null,
  showClose: false,
  showBack: false,
})

const emit = defineEmits<{
  save: [page: any]
  delete: [id: string]
  cancel: []
  close: []
  back: []
}>()

const { t } = useT()
const { watchDebounced } = await import('@vueuse/core')
const { getPageType } = usePageTypes()
const { locale, locales } = useI18n()
const availableLocales = computed(() =>
  (locales.value as Array<{ code: string, name: string }>).map(l => ({ code: l.code, name: l.name })),
)
const { teamSlug: teamSlugRef, getTeamId } = useTeamContext()
// After a reset the page list re-asks which pages are unsaved (#5891)
const { bumpReset } = usePagesUnsaved()

// AI page generator
const showAiGenerator = ref(false)

// The page record — mode, state, load, save, delete — is usePageRecord (#2323). The
// component keeps the screen: when to load, what to do with the result, what to tell the user.
const {
  state, action, isLoading, isSaving, loadError,
  reset: resetRecord, load: loadRecord, save: saveRecord, remove: removeRecord, savedContent,
  isSettingsUnsaved, isNewPageChanged, restoreSettings, savedSettings, restoreContent, savedContents,
} = usePageRecord(
  { pageId: () => props.pageId, defaultParentId: () => props.defaultParentId, fallbackLocale: () => locale.value },
  usePageRecordDeps(() => getCurrentUser().name),
)

// Get current user for collab
const getCurrentUser = () => {
  try {
    if (typeof useSession === 'function') {
      const { user: sessionUser } = useSession()
      if (sessionUser?.value) {
        const u = sessionUser.value as unknown as Record<string, unknown>
        return {
          // The real user id rides along so the collab room names who is here (#3984)
          ...(u.id != null ? { id: String(u.id) } : {}),
          name: String(u.name || u.email || t('pages.editor.anonymous')),
          color: undefined
        }
      }
    }
  } catch {
    // Auth package not installed
  }
  return { name: t('pages.editor.anonymous'), color: undefined }
}

// Set up collab for content if package is installed
const collabRoomIdForContent = computed(() =>
  action.value === 'update' && props.pageId
    ? `pagesPages-${props.pageId}`
    : null
)

let collabLocalizedContent: any = null

// Set up localized content sync
try {
  // @ts-ignore - useCollabLocalizedContent only exists when crouton-collab is
  // installed (e.g. velo, triage). Apps without it can't resolve the name,
  // so the runtime typeof-guard is suppressed here. @ts-expect-error can't be used:
  // it would be flagged as unused in apps where collab IS present.
  if (typeof useCollabLocalizedContent === 'function') {
    // @ts-ignore - see note above (symbol absent without crouton-collab)
    collabLocalizedContent = useCollabLocalizedContent({
      roomId: collabRoomIdForContent.value,
      roomType: 'pagesPages',
      fieldPrefix: 'content',
      user: getCurrentUser()
    })
  }
} catch {
  // Collab package not installed
}

// Stored HTML on a co-editing site (#5660): `fillSchema` comes from a hidden real editor
// (Editor/SchemaProbe.vue, mounted only while `needsSchema`). `liveCopyHeld` = a language
// can't be converted, so this load runs without the live copy: the editor shows the stored
// text read-only with the #5615 warning, and Save keeps it.
const liveCopyHeld = ref(false)
const needsSchema = ref(false)
const fillSchema = shallowRef<Schema | null>(null)

// Collab connection for CroutonI18nInput. Once the live copy has loaded it stays attached
// while the connection is gone, so the editor is never replaced (#5620).
const { liveCopy: rawLiveCopy, connected: liveConnected } = useLiveCopy(collabLocalizedContent, collabRoomIdForContent, getCurrentUser)
const collabForI18n = computed(() => liveCopyHeld.value ? undefined : rawLiveCopy.value)

// Fetch all pages for parent selector
const { items: allPages, pending: pagesPending } = await useCollectionQuery('pagesPages')


// Sync title/slug to ghost page in sidebar during creation
const { updateGhost } = useGhostPage()
watch(
  () => {
    const t = state.value.translations as Record<string, { title?: string, slug?: string }> | undefined
    if (!t) return null
    // Use current locale, fall back to first available
    const localeData = t[locale.value] || Object.values(t)[0]
    return { title: localeData?.title, slug: localeData?.slug }
  },
  (val) => {
    if (action.value === 'create' && val) {
      updateGhost({
        title: val.title || t('pages.newPagePlaceholder'),
        slug: val.slug || ''
      })
    }
  },
  { deep: true }
)

// Auto-fill slug from title while typing (create mode only)
// Tracks last auto-generated slug per locale so manual edits are respected
const lastAutoSlug = reactive<Record<string, string>>({})

if (!props.pageId) {
  watchDebounced(
    () => {
      const t = state.value.translations as Record<string, { title?: string }> | undefined
      if (!t) return {} as Record<string, string>
      return Object.fromEntries(
        Object.entries(t).map(([loc, data]) => [loc, data?.title || ''])
      )
    },
    (titles: Record<string, string>) => {
      const translations = state.value.translations as Record<string, Record<string, unknown>>
      if (!translations) return

      for (const [loc, title] of Object.entries(titles)) {
        if (!title) continue
        const currentSlug = (translations[loc]?.slug as string) || ''
        const wasAutoFilled = currentSlug === '' || currentSlug === lastAutoSlug[loc]

        if (wasAutoFilled) {
          const newSlug = slugify(title)
          if (!translations[loc]) translations[loc] = {}
          translations[loc].slug = newSlug
          lastAutoSlug[loc] = newSlug
        }
      }
    },
    { debounce: 300, deep: true }
  )
}

// Track content ready state
const contentReady = ref(action.value === 'create')

// Load page data when pageId changes
watch(
  () => props.pageId,
  async (newId) => {
    if (!newId) {
      resetRecord()
      contentReady.value = true
      return
    }
    liveCopyHeld.value = false
    const pageData = await loadRecord(newId)
    if (!pageData) return // loadError is set; the error state renders
    contentReady.value = false
    // Initialize collab content if available
    if (collabLocalizedContent && pageData.translations) {
      const translations = pageData.translations as Record<string, { content?: unknown }>

      // Fill once per load and never force: a reconnect must not refill or
      // replace the room, or two open windows double the page (#3983).
      let filled = false
      let stopFill: (() => void) | undefined
      stopFill = watch(
        () => collabLocalizedContent?.synced?.value,
        (synced) => {
          if (synced && !filled) {
            filled = true
            stopFill?.()
            fillLiveCopy(newId, translations)
          }
        },
        { immediate: true }
      )
      if (filled) stopFill()
    } else {
      contentReady.value = true
    }
  },
  { immediate: true }
)

// Fill the live copy from the stored translations — JSON as is, HTML converted with a
// real editor's schema (#5660). The content editor waits (contentReady) until this is done,
// so an empty editable live copy is never shown.
async function fillLiveCopy(pageId: string, translations: Record<string, { content?: unknown }>) {
  const hasContent = (loc: string) => !!collabLocalizedContent?.hasContent?.(loc)
  let plan = planLiveCopyFill(translations, fillSchema.value, hasContent)
  if (plan.needsSchema) {
    needsSchema.value = true
    await new Promise<void>((resolve) => {
      const stop = watch(fillSchema, (schema) => {
        if (!schema) return
        stop()
        resolve()
      }, { immediate: true })
    })
    plan = planLiveCopyFill(translations, fillSchema.value, hasContent)
  }
  // Another page was opened while waiting: this load is gone
  if (props.pageId !== pageId) return
  if (!plan.needsSchema) {
    if (plan.held) liveCopyHeld.value = true
    else for (const { locale: loc, doc } of plan.fills) collabLocalizedContent.setContentJson(loc, doc)
  }
  needsSchema.value = false
  contentReady.value = true
}

// Computed values
const selectedPageType = computed(() => getPageType(state.value.pageType) as any)
const isRegularPage = computed(() => {
  const pt = state.value.pageType
  return !pt || pt === 'regular' || pt === 'core:regular' || pt === 'pages:regular' || pt.endsWith(':regular')
})

// Whether the block editor should be shown (regular pages + page types with hasBlockContent)
const showBlockEditor = computed(() => {
  return isRegularPage.value || selectedPageType.value?.hasBlockContent === true
})

// Collection page type detection (publishable item pages — e.g. bookings:bookingsLocations-detail)
const isCollectionPage = computed(() => !!selectedPageType.value?.collection)
const collectionPageName = computed(() => selectedPageType.value?.collection || '')

// Collection binder page type detection (pages:collection-binder)
const isBinderPage = computed(() => selectedPageType.value?.fullId === 'pages:collection-binder')


// Page type options
// name/description are i18n keys (see each app's app.config.ts pageTypes).
// t() returns the key unchanged when missing, so dynamic collection-derived
// types (plain-string names) stay safe.
// Page-type options for the Settings panel's stacked radio picker (create mode).
// Description is an i18n key authored by the package that registers the type
// (app.config pageTypes); collection-derived types may have none → name only.

// Access code for scoped visibility — manages the ('page', pageId) grant via
// the access-code endpoint. The code is hashed server-side, so we only ever
// know whether one exists.

// Form submission
async function handleSubmit() {
  // Decided before the save (#5775): the leave guard's save on a new page creates it without
  // emitting `save`, so the layout doesn't open it and the person goes where they tapped.
  const shouldEmit = emitsSaveAfterSubmit({ fromLeaveGuard: submittingForLeave, isNew: action.value !== 'update' })
  // Live collab fragments (locale → TipTap JSON) win over the form's content while the
  // block editor is open; the record takes them as plain data.
  // Nothing while the live copy is held (#5660): Save keeps the stored text.
  const collabContent = collabContentForSave({ held: liveCopyHeld.value, showBlockEditor: showBlockEditor.value, source: collabLocalizedContent })

  const result = await saveRecord({ showBlockEditor: showBlockEditor.value, isRegularPage: isRegularPage.value, collabContent })
  if (!result.ok) {
    if (result.reason === 'title-required') {
      const notify = useNotify()
      notify.error(t('pages.errors.titleRequired'), { description: t('pages.errors.titleRequiredDescription') })
    }
    return
  }
  // Whatever was saved, the restored copy is now part of the save (#5070)
  restoredVersion.value = null
  // History lists the new save (#5025). The Activité row is written after the reply
  // (waitUntil), so refresh now and once more a second later — one retry, no polling.
  // Optional calls: without crouton-events the History component is a stub with no refresh.
  historyRef.value?.refresh?.()
  setTimeout(() => historyRef.value?.refresh?.(), 1000)
  if (shouldEmit) emit('save', result.page)
}

// Delete handler — confirmation is the two-step "Delete? → confirm" in the
// toolbar's ⋯ overflow menu
function handleDelete() {
  removeRecord().then((id) => {
    if (id) emit('delete', id)
  })
}

// Translatable fields, split across tabs (#307): title + slug live in the
// Settings tab (the page's identity), the block content fills the Content tab.

// Editor body tabs — the page config surfaces (Content / SEO / Settings) as a
// horizontal nav so nothing hides in a slideover or an overflow menu (#307).
// Panels are kept mounted (v-show) so switching tabs never resets the block
// editor / i18n input state.
// Content is the first tab and an existing page opens on it (#4608); a new
// page opens on Settings, where its still-empty required title + slug live.
// Order + default come from utils/editor-tabs.ts.
const activeTab = ref<EditorTabId>(defaultEditorTab(props.pageId))
watch(() => props.pageId, (id) => {
  activeTab.value = defaultEditorTab(id)
})
type EditorTab = { id: EditorTabId, label: string, icon: string }
const editorTabs = computed<EditorTab[]>(() => {
  const meta: Record<EditorTabId, Omit<EditorTab, 'id'>> = {
    content: { label: t('pages.editor.tabContent', 'Content'), icon: 'i-lucide-file-text' },
    settings: { label: t('pages.editor.settings', 'Settings'), icon: 'i-lucide-settings' },
    seo: { label: t('pages.editor.tabSeo', 'SEO'), icon: 'i-lucide-search' }
  }
  return editorTabOrder(isCollectionPage.value).map(id => ({ id, ...meta[id] }))
})
const tabItems = computed(() => editorTabs.value.map(t => ({ value: t.id, label: t.label, icon: t.icon })))
// If the active tab disappears (e.g. switching to a collection page drops SEO),
// fall back to Content so the body never goes blank.
watch(editorTabs, (tabs) => {
  if (!tabs.some(tab => tab.id === activeTab.value)) activeTab.value = 'content'
})

// Shared editing locale (#307) — ONE language menu in the editor's top bar drives every translatable field across all tabs (title/slug, content,
// SEO). Seeded from the app locale.
const editingLocale = ref<string>(locale.value || 'en')
const localeOptions = computed(() =>
  (locales.value as Array<string | { code: string, name?: string }>).map((l) => {
    const code = typeof l === 'string' ? l : l.code
    const name = typeof l === 'string' ? l : (l.name || l.code)
    return { value: code, label: name }
  })
)
// Multi-locale apps only: a single-locale app needs no selector.
const showLanguageBar = computed(() => localeOptions.value.length > 1)
const toolbarLocaleOptions = computed(() => showLanguageBar.value ? localeOptions.value : [])

// Unsaved (#4743, #5009) — the "not saved yet" dot (on the History icon, or on Save without Activité, #5025): the live copy of the editing locale differs from the
// saved content, OR a Settings/SEO/toolbar field differs from the last save (usePageRecord's
// snapshot; works without collab too). `liveTick` follows the live fragment's own change events (observeDeep),
// so a typed edit, Claude's edit_page and a Reset to last save all re-run the compare.
// Apps without co-editing (`collabLocalizedContent` null) compare every language's
// `state.translations[loc].content` with its saved content instead (#5669) — reactive on
// `state`, so no tick is needed there.
const liveTick = ref(0)
watch(
  [collabForI18n, editingLocale],
  ([collab, loc], _old, onCleanup) => {
    if (!collab) return
    const fragment = collab.getXmlFragment(loc)
    if (!fragment?.observeDeep) return
    const bump = () => { liveTick.value++ }
    fragment.observeDeep(bump)
    liveTick.value++
    onCleanup(() => fragment.unobserveDeep(bump))
  },
  { immediate: true }
)
// The languages whose content is unsaved (#5669): with co-editing only the editing locale's
// live copy (as before); without it, every language of the page state.
const contentLocales = computed<string[]>(() => {
  void liveTick.value
  if (action.value !== 'update' || !contentReady.value || !showBlockEditor.value) return []
  return unsavedContentLocales({
    coEditing: !!collabLocalizedContent,
    live: collabForI18n.value,
    editingLocale: editingLocale.value,
    translations: state.value.translations,
    saved: savedContents.value && comparableSaved(savedContents.value),
  })
})
// With co-editing, the editing language's stored HTML is compared as the converted doc the
// live copy was filled with (#5660); without it, the saved text as it is.
function comparableSaved(saved: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!collabLocalizedContent) return saved
  const loc = editingLocale.value
  return { ...saved, [loc]: savedForCompare(saved[loc], fillSchema.value) }
}
const isContentUnsaved = computed(() => contentLocales.value.length > 0)
const isUnsaved = computed(() => isContentUnsaved.value || (action.value === 'update' && isSettingsUnsaved.value))

// The kept copy last restored from History (#5070) — the unsaved card names it until Save or Reset.
const restoredVersion = ref<RestoredVersion | null>(null)

// What is unsaved, field by field — the History panel's unsaved card (#5025). Same checks as isUnsaved.
const unsavedChanges = computed(() => action.value === 'update'
  ? listPageUnsavedChanges(state.value, savedSettings.value, isContentUnsaved.value, editingLocale.value, restoredVersion.value, contentLocales.value)
  : [])

// Reset to last save (#4743, #5009): settings go back from the snapshot (this form, all
// locales); when the content was unsaved, the server resets this locale's live room to the
// saved content. That update reaches this editor too, observeDeep fires, and the
// dot goes away on its own. A page stored as HTML is refused (409 + the stored text)
// and converted back here; settings go back only once the text did (#5697).
// The History unsaved card's Save submits the same form as the toolbar Save (#5025).
const formRef = ref<{ submit: () => Promise<void> } | null>(null)
function submitForm() {
  formRef.value?.submit()
}
const showThrowAwayConfirm = ref(false)
const isThrowingAway = ref(false)
async function confirmThrowAway() {
  // Decided before anything changes (#5620): offline with unsaved text changes nothing,
  // settings included — the server would reset the room and the reconnect undo it.
  const throwAway = throwAwayAction({
    contentUnsaved: isContentUnsaved.value,
    hasLiveCopy: !!collabForI18n.value,
    connected: liveConnected.value,
  })
  if (throwAway === 'offline') {
    useNotify().error(t('pages.editor.resetToLastSaveFailed'))
    showThrowAwayConfirm.value = false
    return
  }
  // Without co-editing there is no live room to reset: put every language's content back here (#5669)
  if (!collabLocalizedContent) restoreContent()
  if (throwAway === 'settings-only') {
    restoreSettings()
    showThrowAwayConfirm.value = false
    restoredVersion.value = null
    return
  }
  isThrowingAway.value = true
  try {
    const locale = editingLocale.value
    // A plain string: the typed route map would match it to the GET-only `[...slug]` route
    const url: string = `/api/teams/${getTeamId()}/pages/${props.pageId}/discard-live`
    const result = await discardLiveContent({
      locale,
      post: () => $fetch(url, { method: 'POST', body: { locale } }),
      schema: () => fillSchema.value,
      setContentJson: (l, d, f) => collabLocalizedContent.setContentJson(l, d, f),
      restoreSettings,
      afterReset: bumpReset,
    })
    if (result === 'done') {
      showThrowAwayConfirm.value = false
      restoredVersion.value = null
    } else {
      useNotify().error(t('pages.editor.resetToLastSaveFailed'))
    }
  } finally {
    isThrowingAway.value = false
  }
}

// Title of the currently-edited locale — used as the SEO-title placeholder (empty SEO title ⇒ falls back to the title).
const currentTitle = computed(() => {
  const tr = state.value.translations as Record<string, { title?: string }> | undefined
  return tr?.[editingLocale.value]?.title || ''
})

// Ask before leaving a saved page with unsaved changes (#5740), or a new page once anything
// was typed (#5775) — only inside CroutonWorkspaceLayout (the public drawer gets null).
// Co-edited text doesn't count on a saved page.
const leaveHasChanges = computed(() => pageLeaveHasChanges({
  isNew: action.value !== 'update',
  newPageChanged: isNewPageChanged.value,
  settingsUnsaved: isSettingsUnsaved.value,
  contentUnsaved: isContentUnsaved.value,
  coEditing: !!collabLocalizedContent,
}))
// True only while the leave guard's save runs (#5775); the Save buttons never set it.
let submittingForLeave = false
useWorkspaceLeaveGuard({
  hasChanges: leaveHasChanges,
  save: () => submitForLeave({
    setFlag: (v) => { submittingForLeave = v },
    submit: () => formRef.value?.submit() ?? Promise.resolve(),
  }),
  label: () => currentTitle.value || t('pages.untitled'),
})

// SEO fields are translatable too — they follow the shared editing locale.

// Preview locale (for language selector in preview panel)

// Metadata: created/updated info

// Preview drawer state
const showPreview = ref(false)

// History panel (#4935): this page's changes from the Activité log
const showHistory = ref(false)
// The phone ⋯ sheet (#5196): History and Preview open inside it as a second screen
const moreSheet = ref<'closed' | 'menu' | 'history' | 'preview'>('closed')
// The History list, refreshed after a save (#5025); the core stub exposes nothing
const historyRef = ref<{ refresh?: () => unknown } | null>(null)
// History's body is written once and shown in the phone ⋯ sheet or the laptop slide-over
const [DefineHistoryBody, ReuseHistoryBody] = createReusableTemplate()

// « Restaurer cette version » (#5070): History entries with kept text copies
// (`metadata.versions`, #5053) get a button per language. Only where restoring shows:
// update mode, live collab (the unsaved check needs it) and the block editor, for an editor.
let canEdit: Readonly<{ value: boolean }> = ref(false)
try {
  canEdit = useCan('pages:edit', { server: false })
} catch {
  // Auth package not installed or useCan unavailable
}
const canRestore = computed(() => canRestorePage({
  isUpdate: action.value === 'update',
  hasLiveCopy: !!collabForI18n.value,
  connected: liveConnected.value,
  showBlockEditor: showBlockEditor.value,
  canEdit: canEdit.value,
}))

/** The `[locale, versionId]` pairs of an entry's `metadata.versions` (ignores anything malformed). */
function eventVersions(event: { metadata?: Record<string, unknown> | null }): Array<[string, string]> {
  const versions = event?.metadata?.versions
  if (!versions || typeof versions !== 'object' || Array.isArray(versions)) return []
  return Object.entries(versions as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '')
}

/** The versions an entry offers to restore: none while restore isn't possible (the buttons then render nothing). */
function restorableVersions(event: { metadata?: Record<string, unknown> | null }): Array<[string, string]> {
  return canRestore.value ? eventVersions(event) : []
}

const showRestoreConfirm = ref(false)
const restoreState = ref<RestoreConfirmState>('loading')
const restoreTarget = ref<KeptVersion | null>(null)

async function openRestoreConfirm(versionId: string) {
  restoreTarget.value = null
  restoreState.value = 'loading'
  showRestoreConfirm.value = true
  try {
    // A plain string: the typed route map has no entry for this nested route
    const url: string = `/api/teams/${getTeamId()}/pages-pages/${props.pageId}/versions/${versionId}`
    const version = await $fetch<KeptVersion>(url)
    const parsed = parseVersionContent(version.content)
    if (parsed.error) {
      restoreState.value = 'gone'
      return
    }
    restoreTarget.value = version
    restoreState.value = isVersionAlreadySaved(parsed.data, savedContent(version.locale)) ? 'already-saved' : 'ready'
  } catch {
    restoreState.value = 'gone'
  }
}

// Restore never saves: it only puts the copy into the live editor of its language.
function confirmRestore() {
  const version = restoreTarget.value
  const collab = collabForI18n.value
  showRestoreConfirm.value = false
  if (!version || !collab || !liveConnected.value) return
  showHistory.value = false
  moreSheet.value = 'closed'
  activeTab.value = 'content'
  const { error } = restorePageVersion({ version, collab, savedContent, editingLocale, restoredVersion })
  if (error) useNotify().error(t('pages.editor.restoreVersionGone'))
}

// Detect optional packages via croutonApps registration
const { hasApp } = useCroutonApps()
const hasAI = hasApp('ai')

// Build a preview page object from current form state + live (unsaved) Yjs content.
// Re-reads on drawer open and on every live change while open (#5198).
const previewLive = computed(() => showPreview.value || moreSheet.value === 'preview')
// While the live copy is held (#5660) the preview shows the stored text, not the empty live copy
const previewCollab = collabLocalizedContent
  ? {
      getActiveFragments: () => liveCopyHeld.value ? [] : collabLocalizedContent.getActiveFragments(),
      getContentJson: (loc: string) => collabLocalizedContent.getContentJson(loc),
    }
  : null
const previewPage = livePagePreview({ state, collab: previewCollab, showBlockEditor, showPreview: previewLive, liveTick })

// Build public URL for the current page (used by "Open in public" button).
// Resolves the canonical nested path (/{team}/{locale}/{parent}/{child}) via
// usePageLink so the link honors the page hierarchy. Falls back to the flat
// leaf-slug URL when the page isn't in the resolver's list yet (e.g. just
// published and not refetched).
const { resolve: resolvePageUrl } = usePageLink()
const { hideLocaleInUrl } = useDomainContext()
const publicUrl = computed(() => {
  const teamSlug = teamSlugRef.value
  if (!teamSlug || action.value === 'create') return null

  const resolved = resolvePageUrl(state.value.id as string | undefined)
  if (resolved) return resolved

  const translations = state.value.translations as Record<string, { slug?: string }> | undefined
  const slug = translations?.[locale.value]?.slug
    || (translations ? Object.values(translations)[0]?.slug : null)
  if (!slug && slug !== '') return null
  const loc = locale.value || 'en'
  return buildEditorFallbackPath({ team: teamSlug, locale: loc, slug, hideLocaleInUrl: hideLocaleInUrl.value })
})

// Expose state for parent components (e.g., InlineEditor live preview)
defineExpose({ state })
</script>

<template>
  <div class="h-full flex flex-col">
    <!-- History's body, defined once (#5760): the unsaved card (#5025) + the activity log with
         Restore buttons. Reused in the phone ⋯ sheet and the laptop History slide-over. -->
    <DefineHistoryBody>
      <CroutonPagesEditorUnsavedCard
        v-if="isUnsaved"
        class="mb-4"
        :changes="unsavedChanges"
        :is-saving="isSaving"
        @save="submitForm"
        @reset-to-save="showThrowAwayConfirm = true"
      />
      <CroutonActivityItemHistory
        v-if="state.id"
        ref="historyRef"
        collection-name="pagesPages"
        :item-id="state.id"
        :line-changes="(event: { metadata?: Record<string, unknown> | null }) => historyLineChanges(event, t)"
      >
        <template #item-actions="{ event }">
          <CroutonPagesEditorRestoreVersionButtons
            :versions="restorableVersions(event)"
            @restore="openRestoreConfirm"
          />
        </template>
      </CroutonActivityItemHistory>
    </DefineHistoryBody>

    <!-- Hidden real editor that hands out the schema stored HTML is converted with (#5660) -->
    <CroutonPagesEditorSchemaProbe v-if="needsSchema" @schema="fillSchema = $event" />

    <!-- Loading state -->
    <div v-if="isLoading" class="flex-1 flex items-center justify-center">
      <div class="text-center">
        <UIcon name="i-lucide-loader-2" class="size-8 animate-spin text-muted mb-2" />
        <p class="text-sm text-muted">{{ t('pages.editor.loadingPage') }}</p>
      </div>
    </div>

    <!-- Error state -->
    <div v-else-if="loadError" class="flex-1 flex items-center justify-center">
      <div class="text-center">
        <UIcon name="i-lucide-alert-circle" class="size-8 text-error mb-2" />
        <p class="text-sm text-error">{{ loadError }}</p>
        <UButton
          size="sm"
          color="primary"
          variant="soft"
          class="mt-3"
          @click="emit('cancel')"
        >
          {{ t('common.back') }}
        </UButton>
      </div>
    </div>

    <!-- Form -->
    <UForm
      v-else
      ref="formRef"
      :state="state"
      class="flex flex-col h-full"
      @submit="handleSubmit"
    >
      <!-- Consolidated bar (#5196): back · name · language · ⋯ · save -->
      <CroutonPagesEditorToolbar
        :action="action"
        :title="currentTitle"
        v-model:status="state.status"
        v-model:visibility="state.visibility"
        :is-regular-page="isRegularPage"
        :has-ai="hasAI"
        :is-saving="isSaving"
        :unsaved="isUnsaved"
        :show-close="showClose"
        :show-back="showBack"
        :page-id="state.id"
        :public-url="publicUrl"
        v-model:editing-locale="editingLocale"
        v-model:sheet="moreSheet"
        :locale-options="toolbarLocaleOptions"
        @show-ai-generator="showAiGenerator = true"
        @show-preview="showPreview = true"
        @cancel="emit('cancel')"
        @delete="handleDelete"
        @reset-to-save="showThrowAwayConfirm = true"
        @show-history="showHistory = true"
        @close="emit('close')"
        @back="emit('back')"
      >
        <!-- Content / Settings / SEO — the shared tab strip (#5139); look from app config croutonTabs.variant -->
        <CroutonTabs v-model="activeTab" :bar="false" :items="tabItems">
          <template #default="{ item }">
            <span :data-review="`editor-tab-${item.value}`">{{ item.label }}</span>
          </template>
        </CroutonTabs>

        <!-- Phone ⋯ sheet second screens (#5196): the same History and Preview as the
             slide-overs below, shown inside the sheet -->
        <template #history>
          <ReuseHistoryBody />
        </template>
        <template #preview>
          <CroutonPagesEditorPreviewFrame class="flex-1 min-h-0" :page="previewPage" :locale="editingLocale" />
        </template>
      </CroutonPagesEditorToolbar>

      <!-- Tab panels — all kept mounted (v-show) so the block editor / i18n
           input never loses state when switching tabs. -->
      <div class="flex-1 min-h-0 overflow-auto">
        <!-- ───────── Settings (title + slug + page setup) ───────── -->
        <!-- Bare wrapper: the extracted tab owns its own layout (`mx-auto max-w-3xl
             px-4 py-4`), so repeating those classes here applied the padding TWICE and
             shifted every control 16px down and right. Matches the SeoTab wrapper. -->
        <div v-show="activeTab === 'settings'">
          <CroutonPagesEditorSettingsTab
            v-model:page="state"
            :action="action"
            :editing-locale="editingLocale"
            :has-ai="hasAI"
            :selected-page-type="selectedPageType"
            :pages="allPages"
            :pages-pending="pagesPending"
          />
        </div>

        <!-- ───────── Content (block editor fills the whole tab) ───────── -->
        <div v-show="activeTab === 'content'" class="flex h-full flex-col">
          <CroutonPagesEditorContentTab
            v-model:translations="state.translations"
            v-model:config="state.config"
            v-model:og-image="state.ogImage"
            v-model:content-ready="contentReady"
            v-model:show-ai-generator="showAiGenerator"
            :page-type="selectedPageType"
            :show-block-editor="showBlockEditor"
            :is-collection-page="isCollectionPage"
            :is-binder-page="isBinderPage"
            :collection-page-name="collectionPageName"
            :editing-locale="editingLocale"
            :collab="collabForI18n"
            :has-ai="hasAI"
            :current-locale="locale"
            :available-locales="availableLocales"
          />
        </div>

        <!-- ───────── SEO & social ───────── -->
        <div v-show="activeTab === 'seo'">
          <CroutonPagesEditorSeoTab
            v-model:translations="state.translations"
            v-model:og-image="state.ogImage"
            v-model:robots="state.robots"
            :editing-locale="editingLocale"
            :current-title="currentTitle"
            :has-ai="hasAI"
            :team-slug="teamSlugRef"
          />
        </div>
      </div>
    </UForm>

    <!-- Reset to last save confirm (#4743). Mounted only while open (v-if), so it teleports after
         History and the phone ⋯ sheet and opens on top (#5760). -->
    <UModal
      v-if="showThrowAwayConfirm"
      v-model:open="showThrowAwayConfirm"
      :title="t('pages.editor.resetToLastSaveConfirmTitle')"
      :description="t('pages.editor.resetToLastSaveConfirmBody')"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="showThrowAwayConfirm = false">
            {{ t('common.cancel') }}
          </UButton>
          <UButton color="error" :loading="isThrowingAway" data-review="editor-throw-away-confirm" @click="confirmThrowAway">
            {{ t('pages.editor.resetToLastSaveAction') }}
          </UButton>
        </div>
      </template>
    </UModal>

    <!-- Preview Slideover (#2325) -->
    <CroutonPagesEditorPreviewSlideover
      v-model:open="showPreview"
      :page="previewPage"
      :initial-locale="editingLocale"
    />

    <!-- History panel (#4935) — opened from the toolbar History icon (#5025) -->
    <USlideover v-model:open="showHistory" side="right" :ui="{ content: 'w-full sm:max-w-md' }">
      <template #content="{ close }">
        <div class="flex flex-col h-full">
          <div class="flex items-center justify-between px-4 py-3 border-b border-default">
            <div class="flex items-center gap-2">
              <UIcon name="i-lucide-history" class="size-4 text-muted" />
              <span class="text-sm font-medium">{{ t('pages.editor.historyTitle') }}</span>
            </div>
            <UButton
              variant="ghost"
              color="neutral"
              size="sm"
              icon="i-lucide-x"
              :aria-label="t('common.close')"
              @click="close"
            />
          </div>
          <div class="flex-1 overflow-auto p-4 pb-[calc(1rem+var(--crouton-pill-space,0px))]">
            <!-- Unsaved card (#5025): what changed since the last save, with Save + Reset -->
            <ReuseHistoryBody />
          </div>
        </div>
      </template>
    </USlideover>

    <!-- Restore a kept text copy confirm (#5070). Mounted only while open (v-if), so it teleports
         after History and the phone ⋯ sheet and opens on top (#5760); template order no longer
         matters. -->
    <CroutonPagesEditorRestoreVersionModal
      v-if="showRestoreConfirm"
      v-model:open="showRestoreConfirm"
      :state="restoreState"
      :version="restoreTarget"
      @confirm="confirmRestore"
    />
  </div>
</template>
