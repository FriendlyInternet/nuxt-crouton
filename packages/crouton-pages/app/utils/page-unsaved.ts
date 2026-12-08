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

/** The doc's real blocks, or undefined for a non-doc or an empty page. */
function docContent(value: unknown): CanonicalNode[] | undefined {
  if (!isDoc(value)) return undefined
  const content = canonicalChildren(value.content)
  return content && !isOnlyEmptyParagraph(content) ? content : undefined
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
