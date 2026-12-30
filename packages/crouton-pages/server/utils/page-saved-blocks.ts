/**
 * A published page draws the CURRENT version of each saved block (#6054).
 *
 * Page content is a TipTap doc (a JSON string or an object). A `paneBlock` node —
 * at any depth, a `mediaTextBlock` holds blocks too — carries a layout in
 * `attrs.layout`; a saved block in it is a `nested` node with a `ref`.
 * `followSavedBlocksInContents` replaces each such copy with the team's saved
 * row (`followSavedBlocks`, crouton-layout), in the answer only — the stored
 * page is never written.
 *
 * - each content comes back as the same type (string → string, object → object);
 *   HTML, invalid JSON and content without a saved block come back unchanged.
 * - no `ref` anywhere → no `layout_configs` query.
 * - any error (also a missing `layout_configs` table, as in pocs without
 *   crouton-layout's table) is caught: the content as stored.
 * - the block registry is the app's `croutonLayoutBlocks` (as in
 *   crouton-mcp-toolkit's pages deps).
 */
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import type { CroutonLayoutBlockRegistry } from '@fyit/crouton-core/app/types/layout-block'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import { followSavedBlocks } from '@fyit/crouton-layout/app/utils/layout-saved-blocks'
import { readTeamSavedBlocks } from '@fyit/crouton-layout/server/utils/saved-blocks'

/** Same cap as the layout walkers — a deep doc can't blow the stack. */
const MAX_DEPTH = 24

type Follow = (layout: LayoutTree) => LayoutTree
type Obj = Record<string, unknown>

/** A doc node as this walker reads it. */
interface DocNode {
  type?: unknown
  attrs?: Obj
  content?: unknown
}

/** The app's layout block registry ({} when there is none). */
function blockRegistry(): CroutonLayoutBlockRegistry {
  try {
    const appConfig = useAppConfig() as { croutonLayoutBlocks?: CroutonLayoutBlockRegistry }
    return appConfig.croutonLayoutBlocks ?? {}
  } catch {
    return {}
  }
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null
}

/** An object within the depth cap. */
function walkable(value: unknown, depth: number): value is Obj {
  return isObj(value) && depth <= MAX_DEPTH
}

/** `JSON.parse`, or null when it fails. */
function tryParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** A JSON object string parsed; null for HTML or anything else. */
function parseJsonText(content: unknown): unknown {
  return typeof content === 'string' && content.trimStart().startsWith('{') ? tryParse(content) : null
}

/** The doc of a content value: the object itself, or the parsed JSON string; null for HTML / invalid JSON. */
function docOf(content: unknown): unknown {
  return isObj(content) ? content : parseJsonText(content)
}

/** A doc node's child blocks ([] when none). */
function childrenOf(node: DocNode): unknown[] {
  return Array.isArray(node.content) ? node.content : []
}

/** The layout of a `paneBlock` node, else undefined. */
function paneLayout(node: DocNode): unknown {
  return node.type === 'paneBlock' ? node.attrs?.layout : undefined
}

/** Does this doc hold a saved block (a `ref`) inside some `paneBlock` layout? */
function hasSavedBlock(node: unknown, depth = 0): boolean {
  if (!walkable(node, depth)) return false
  return layoutHasRef(paneLayout(node), 0) || childrenOf(node).some(child => hasSavedBlock(child, depth + 1))
}

/** A `nested` layout node with a `ref`. */
function isRefNode(value: Obj): boolean {
  return value.type === 'nested' && typeof value.ref === 'string' && value.ref !== ''
}

/** Any `nested` node with a `ref` in this raw layout value (root, breakpoint roots, nested layouts). */
function layoutHasRef(value: unknown, depth: number): boolean {
  if (!walkable(value, depth)) return false
  return isRefNode(value) || Object.values(value).some(child => layoutHasRef(child, depth + 1))
}

/** The doc with each `paneBlock` layout followed; the SAME object when nothing changed. */
function followDoc(node: unknown, follow: Follow, depth = 0): unknown {
  if (!walkable(node, depth)) return node
  return followChildren(followPane(node, follow), follow, depth)
}

/** The node with its pane layout followed (same node when unchanged). */
function followPane(node: DocNode, follow: Follow): DocNode {
  const layout = paneLayout(node)
  if (!layout) return node
  const next = followLayout(layout, follow)
  return next === layout ? node : { ...node, attrs: { ...node.attrs, layout: next } }
}

/** The node with its child blocks followed (same node when unchanged). */
function followChildren(node: DocNode, follow: Follow, depth: number): DocNode {
  const children = childrenOf(node)
  const next = children.map(child => followDoc(child, follow, depth + 1))
  return next.every((child, i) => child === children[i]) ? node : { ...node, content: next }
}

/** One stored layout, followed (only a valid tree holding a `ref`; anything else as it is). */
function followLayout(layout: unknown, follow: Follow): unknown {
  const tree = layoutHasRef(layout, 0) ? sanitizeLayoutTree(layout) : null
  if (!tree) return layout
  const next = follow(tree)
  return next === tree ? layout : next
}

/** One content value followed, in its own type. */
function followContent<T>(content: T, follow: Follow): T {
  const doc = docOf(content)
  const next = doc ? followDoc(doc, follow) : doc
  if (next === doc) return content
  return (typeof content === 'string' ? JSON.stringify(next) : next) as T
}

/**
 * Each content with the team's current saved blocks. One query for all of them,
 * none when no content holds a saved block. Never throws: on any error each
 * content comes back as it was.
 */
export async function followSavedBlocksInContents<T>(teamId: string, contents: T[]): Promise<T[]> {
  try {
    if (!contents.some(c => hasSavedBlock(docOf(c)))) return contents
    const rows = await readTeamSavedBlocks(teamId)
    const registry = blockRegistry()
    const follow: Follow = tree => followSavedBlocks(tree, rows, registry)
    return contents.map(c => followContent(c, follow))
  } catch (error) {
    console.warn('[crouton-pages] saved blocks not followed:', error)
    return contents
  }
}

/**
 * The translations value parsed (string or object) as a COPY, or null — so the
 * caller's object is only replaced, never changed in place.
 */
function translationsOf(value: unknown): Obj | null {
  const parsed = typeof value === 'string' ? tryParse(value) : value
  return isObj(parsed) && !Array.isArray(parsed) ? { ...parsed } : null
}

/** The `content` of a locale entry, or undefined. */
function localeContent(entry: unknown): unknown {
  return isObj(entry) ? entry.content : undefined
}

interface PageWithContent {
  content?: unknown
  translations?: unknown
}

/** One content value of a page: its own `content`, or one language's (`locale`). */
interface Slot {
  page: PageWithContent
  locale?: string
  value: unknown
}

/** The page's `content` (when present) and each language's `content`. */
function pageSlots(page: PageWithContent): Slot[] {
  const own: Slot[] = page.content === undefined ? [] : [{ page, value: page.content }]
  return [...own, ...translationSlots(page)]
}

function translationSlots(page: PageWithContent): Slot[] {
  const translations = translationsOf(page.translations) ?? {}
  return Object.entries(translations).flatMap(([locale, entry]) => {
    const value = localeContent(entry)
    return value === undefined ? [] : [{ page, locale, value }]
  })
}

/** Write a followed value back onto the response object (only when it changed). */
function applySlot(slot: Slot, value: unknown): void {
  if (value === slot.value) return
  if (slot.locale === undefined) slot.page.content = value
  else setLocaleContent(slot.page, slot.locale, value)
}

/** Replace one language's `content`; a string `translations` stays a string. */
function setLocaleContent(page: PageWithContent, locale: string, value: unknown): void {
  const translations = translationsOf(page.translations)!
  translations[locale] = { ...(translations[locale] as Obj), content: value }
  page.translations = typeof page.translations === 'string' ? JSON.stringify(translations) : translations
}

/**
 * Follow saved blocks on page rows (MUTATES the response objects, never the
 * stored row): each `content` and the `content` of every language in
 * `translations` (kept as a string when it was one). One query for all pages.
 */
export async function followSavedBlocksInPages(teamId: string, pages: PageWithContent[]): Promise<void> {
  const slots = pages.flatMap(pageSlots)
  const followed = await followSavedBlocksInContents(teamId, slots.map(s => s.value))
  followed.forEach((value, i) => applySlot(slots[i]!, value))
}
