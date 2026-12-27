/**
 * Which pages hold live text that differs from their last save (#5863) — the
 * pure rule behind GET /api/teams/:id/pages-unsaved.
 *
 * Starts from the team's page rows (so a room of a deleted page or another team
 * never counts), decodes each page's live room (`pagesPages-<id>`) and compares
 * every `content-<locale>` fragment with that language's saved text by the same
 * compare the editor's "not saved" dot uses (`isLiveContentUnsaved`).
 *
 * A language counts when its fragment has content (one empty paragraph is
 * empty), its saved text is a TipTap doc or nothing, and the two differ. Saved
 * text stored as HTML is never reported (the server can't compare it, #5697).
 *
 * `yFragmentToTiptap` / `hasFragmentContent` (crouton-collab's shared/tiptap-yjs)
 * are server auto-imports that ./module.ts adds only when crouton-collab is a
 * layer — no import by name, so crouton-pages does not depend on crouton-collab.
 */
import * as Y from 'yjs'
import { contentByLocale, isLiveContentUnsaved, isNonDocValue, rowTranslations } from '../app/utils/page-unsaved'

export interface PageRow {
  id: string
  pageType?: string | null
  translations?: unknown
  [key: string]: unknown
}

export interface LiveRoomState {
  roomId: string
  state: Uint8Array
}

export type BlockEditorPredicate = (pageType: string | null | undefined) => boolean

/** A regular page always has a block editor — the editor's own rule (`Workspace/Editor.vue`). */
export function isRegularPageType(pt: string | null | undefined): boolean {
  return !pt || pt === 'regular' || pt.endsWith(':regular')
}

interface AppPageTypes { id?: unknown, pageTypes?: unknown }
interface PageTypeEntry { id?: unknown, hasBlockContent?: unknown }

/** `croutonApps` as a list, whether it is an array or an object map. */
function appList(croutonApps: unknown): AppPageTypes[] {
  if (Array.isArray(croutonApps)) return croutonApps
  return croutonApps && typeof croutonApps === 'object' ? Object.values(croutonApps) : []
}

const hasBlockContent = (pt: PageTypeEntry | null | undefined): pt is PageTypeEntry & { id: string } =>
  typeof pt?.id === 'string' && pt.hasBlockContent === true

/** One app's full ids (`<appId>:<pageTypeId>`) of page types with `hasBlockContent: true`. */
function appBlockContentIds(app: AppPageTypes | null | undefined): string[] {
  if (typeof app?.id !== 'string' || !Array.isArray(app.pageTypes)) return []
  return (app.pageTypes as PageTypeEntry[]).filter(hasBlockContent).map(pt => `${app.id}:${pt.id}`)
}

/** The full ids of every app's page types with `hasBlockContent: true`. */
function blockContentTypeIds(croutonApps: unknown): Set<string> {
  return new Set(appList(croutonApps).flatMap(appBlockContentIds))
}

/** "Has a block editor": regular, or a page type (by full id) with `hasBlockContent`. */
export function blockEditorPredicate(croutonApps: unknown): BlockEditorPredicate {
  const ids = blockContentTypeIds(croutonApps)
  return pt => isRegularPageType(pt) || (typeof pt === 'string' && ids.has(pt))
}

/** True when one language of the decoded room holds live text that differs from its save. */
function localeUnsaved(doc: Y.Doc, key: string, saved: Record<string, unknown>): boolean {
  const fragment = doc.getXmlFragment(key)
  if (!hasFragmentContent(fragment)) return false
  const savedValue = saved[key.slice('content-'.length)] ?? null
  if (isNonDocValue(savedValue)) return false
  return isLiveContentUnsaved(yFragmentToTiptap(fragment), savedValue)
}

/** True when any `content-*` language of the room is unsaved for this row. */
function roomUnsaved(row: PageRow, state: Uint8Array, defaultLocale: string): boolean {
  const doc = new Y.Doc()
  try {
    Y.applyUpdate(doc, state)
    const saved = contentByLocale(rowTranslations(row as Record<string, any>, defaultLocale))
    const keys = [...doc.share.keys()].filter(k => k.startsWith('content-'))
    return keys.some(key => localeUnsaved(doc, key, saved))
  } finally {
    doc.destroy()
  }
}

/** The ids of pages (from `rows`) whose live room holds unsaved text, in row order. */
export function unsavedPageIds(
  rows: PageRow[],
  rooms: LiveRoomState[],
  hasBlockEditor: BlockEditorPredicate,
  defaultLocale: string
): string[] {
  const byId = new Map(rooms.map(r => [r.roomId, r.state]))
  return rows
    .filter(row => hasBlockEditor(row.pageType))
    .filter(row => safeRoomUnsaved(row, byId.get(`pagesPages-${row.id}`), defaultLocale))
    .map(row => row.id)
}

/** `roomUnsaved`, false without a room; one corrupt room never fails the whole list. */
function safeRoomUnsaved(row: PageRow, state: Uint8Array | undefined, defaultLocale: string): boolean {
  if (!state) return false
  try {
    return roomUnsaved(row, state, defaultLocale)
  } catch (error) {
    console.warn(`[pages-unsaved] skipped page ${row.id}: its live copy could not be read`, error)
    return false
  }
}
