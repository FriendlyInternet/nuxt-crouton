/**
 * « Restaurer cette version » (#5070): bring a kept text copy (`pages_versions`, #5053) back
 * into the editor as an unsaved change of its language.
 *
 * Rule: restoring never saves. It only sets the live (collab) content of one locale, exactly
 * like typing, so Save and Reset to last save behave as for any unsaved change. No request is
 * made here. Pure, so it runs without Nuxt; contract: `test/page-restore.test.ts`.
 */
import { isLiveContentUnsaved } from './page-unsaved'

/** The restored copy the unsaved card names ("version du … restaurée"). */
export type RestoredVersion = { locale: string, createdAt: string | number }

/** A kept copy as `GET …/versions/[versionId]` returns it. */
export type KeptVersion = { id: string, locale: string, content: string, createdAt: string | number }

/** What the restore confirm shows. */
export type RestoreConfirmState = 'loading' | 'gone' | 'already-saved' | 'ready'

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** A kept copy's `content` → its TipTap doc; anything not a JSON doc is `'invalid'`. */
export function parseVersionContent(content: string): { data: Json, error: null } | { data: null, error: 'invalid' } {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return { data: null, error: 'invalid' }
  }
  if (!isObject(parsed) || parsed.type !== 'doc') return { data: null, error: 'invalid' }
  return { data: parsed, error: null }
}

/** True when the copy is the text saved now (the confirm then offers no Restaurer). */
export function isVersionAlreadySaved(parsed: unknown, saved: unknown): boolean {
  return !isLiveContentUnsaved(parsed, saved)
}

/** A text node's own text. */
function ownText(node: Json): string[] {
  return node.type === 'text' && typeof node.text === 'string' ? [node.text] : []
}

function isProse(value: unknown): value is string {
  return typeof value === 'string' && value.includes(' ')
}

/** Block nodes keep their text in attrs (a hero's title); ids, urls and enums have no space. */
function attrTexts(attrs: unknown): string[] {
  return isObject(attrs) ? Object.values(attrs).filter(isProse) : []
}

/** Every text of a node and its children, in document order. */
function nodeTexts(node: unknown): string[] {
  if (!isObject(node)) return []
  const children = Array.isArray(node.content) ? node.content.flatMap(nodeTexts) : []
  return [...ownText(node), ...attrTexts(node.attrs), ...children]
}

/** The first `max` characters of a doc's text, for the confirm's preview. */
export function versionPreviewText(doc: unknown, max = 150): string {
  const text = nodeTexts(doc).join(' ').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text
}

interface RefLike<T> { value: T }

export interface RestorePageVersionInput {
  version: { locale: string, content: string, createdAt: string | number }
  collab: { setContentJson: (locale: string, content: unknown, force?: boolean) => unknown }
  savedContent: (locale: string) => unknown
  editingLocale: RefLike<string>
  restoredVersion: RefLike<RestoredVersion | null>
}

/**
 * Put a kept copy into the live editor of its locale: switch the editing locale, force the
 * content in, and remember it (for the unsaved card) only when it differs from what is saved
 * now. Unparseable content changes nothing and returns `error: 'invalid'`.
 */
export function restorePageVersion(input: RestorePageVersionInput): { data: { locale: string } | null, error: 'invalid' | null } {
  const { version, collab, savedContent, editingLocale, restoredVersion } = input
  const parsed = parseVersionContent(version.content)
  if (parsed.error) return { data: null, error: 'invalid' }
  editingLocale.value = version.locale
  collab.setContentJson(version.locale, parsed.data, true)
  if (isLiveContentUnsaved(parsed.data, savedContent(version.locale))) {
    restoredVersion.value = { locale: version.locale, createdAt: version.createdAt }
  }
  return { data: { locale: version.locale }, error: null }
}
