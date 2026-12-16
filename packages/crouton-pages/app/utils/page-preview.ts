/**
 * The page object the editor's « Preview » drawer renders (#5198).
 *
 * `buildPagePreview` is pure: it copies `state.translations` and, when a collab
 * handle is given, overlays each active locale's live (unsaved) content from
 * Yjs. Yjs is not Vue-reactive, so `livePagePreview` wraps it in a computed
 * that re-runs when the drawer opens (`showPreview`) and on every live change
 * of the editing locale (`liveTick`) while the drawer is open. Contract:
 * `test/page-preview.test.ts`.
 */
import { computed, type ComputedRef, type Ref } from 'vue'

type Translations = Record<string, { title?: string, slug?: string, content?: string }>

export interface PreviewCollab {
  getActiveFragments?: () => Array<{ locale: string }>
  getContentJson: (locale: string) => unknown
}

// Loose on purpose: the editor's form state is `{ [x: string]: any }` and the
// drawer's `PreviewPage` prop expects those same values passed through.
export type PreviewState = Record<string, any>

/** Saved translations with each active locale's live Yjs content laid over them. */
function liveTranslations(saved: Translations | undefined, collab: PreviewCollab | null): Translations {
  const translations = { ...saved } as Translations
  const activeFragments = collab?.getActiveFragments?.() ?? []
  for (const { locale: loc } of activeFragments) {
    translations[loc] = { ...translations[loc], content: JSON.stringify(collab!.getContentJson(loc)) }
  }
  return translations
}

export function buildPagePreview(state: PreviewState, collab: PreviewCollab | null) {
  const translations = liveTranslations(state.translations, collab)
  return {
    id: state.id || 'preview',
    teamId: '',
    title: '',
    slug: '',
    pageType: state.pageType,
    config: state.config,
    layout: state.layout,
    status: state.status,
    visibility: state.visibility,
    showInNavigation: state.showInNavigation,
    parentId: state.parentId,
    order: state.order || 0,
    translations
  }
}

export function livePagePreview(opts: {
  state: Readonly<Ref<PreviewState>>
  collab: PreviewCollab | null
  showBlockEditor: Ref<boolean>
  showPreview: Readonly<Ref<boolean>>
  liveTick: Ref<number>
}): ComputedRef<ReturnType<typeof buildPagePreview>> {
  return computed(() => {
    // Only follow live edits while the drawer is open — the editor passes this
    // as a prop, so tracking liveTick when closed would re-render on every keystroke.
    if (opts.showPreview.value) void opts.liveTick.value
    return buildPagePreview(opts.state.value, opts.showBlockEditor.value ? opts.collab : null)
  })
}
