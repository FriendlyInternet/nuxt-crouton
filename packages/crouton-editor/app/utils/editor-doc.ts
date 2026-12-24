/**
 * Stored content that isn't TipTap JSON (#5615).
 *
 * Pages saved before the editor stored JSON hold HTML (or plain text). The block
 * editor runs with `content-type="json"`, so such a string used to open as an empty
 * doc. `toEditorDoc` converts it with the running editor's own schema — the one
 * UEditor builds (StarterKit + Image + Mention + the page blocks, #4799) — so an
 * image or a block the editor knows survives the conversion.
 *
 * Pure: no Vue, no editor instance — only a ProseMirror `Schema` and the input.
 * Browser only: `createDocument` parses HTML with `window.DOMParser`.
 */
import { createDocument } from '@tiptap/core'
import type { Schema } from '@tiptap/pm/model'

export type TipTapDoc = { type: 'doc', content: unknown[] }

/**
 * True for a string with real content that is not TipTap JSON (HTML or plain text).
 * A JSON doc string, `''`, whitespace, `null`, `undefined` and objects → false.
 */
export function isMarkupString(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false
  try {
    const parsed = JSON.parse(value)
    return !(parsed && typeof parsed === 'object')
  } catch {
    return true
  }
}

/** Markup that holds nothing once empty wrappers and spaces are removed (`<p></p>`, `<br>`). */
function isBlankMarkup(value: string): boolean {
  return value
    .replace(/<\/?(?:p|br|div|span)\b[^>]*>/gi, '')
    .replace(/&nbsp;/gi, '')
    .trim() === ''
}

/** True when the doc holds only empty paragraphs: no text and no other node. */
function isEmptyDoc(doc: { content?: Array<{ type?: string, content?: unknown[] }> }): boolean {
  return (doc.content ?? []).every(node =>
    node.type === 'paragraph' && (!node.content || node.content.length === 0))
}

/**
 * Convert HTML or plain text to a TipTap doc with `schema`.
 * `lost` = something went in and nothing came out (e.g. `<video>` the schema lacks),
 * so the caller must not open an empty editor over it.
 */
export function toEditorDoc(value: string, schema: Schema): { doc: TipTapDoc, lost: boolean } {
  const doc = createDocument(value, schema).toJSON() as TipTapDoc
  const lost = isEmptyDoc(doc as any) && !isBlankMarkup(value)
  return { doc, lost }
}

/**
 * A doc as `schema` reads it (block defaults filled in), as a string, without the one
 * empty paragraph the editor adds after a last block that isn't a paragraph.
 * `null` = not a doc this schema can read.
 */
type DocBlock = { type?: string, content?: unknown[] }

/** A JSON string parsed (null when it isn't JSON); anything else as is. */
function parseDocValue(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

/** The value as an object to read as a doc, or null. */
function docObject(value: unknown): object | null {
  const doc = parseDocValue(value)
  return doc && typeof doc === 'object' ? doc : null
}

function isEmptyParagraph(block: DocBlock | undefined): boolean {
  return block?.type === 'paragraph' && !block.content?.length
}

/** The blocks without one trailing empty paragraph (kept when it is the only block). */
function withoutTrailingEmpty(blocks: DocBlock[] = []): DocBlock[] {
  return blocks.length > 1 && isEmptyParagraph(blocks[blocks.length - 1]) ? blocks.slice(0, -1) : blocks
}

/** The doc as `schema` reads it, or null when the schema can't read it. */
function schemaJson(schema: Schema, doc: object): { content?: DocBlock[] } | null {
  try {
    return schema.nodeFromJSON(doc).toJSON() as { content?: DocBlock[] }
  } catch {
    return null
  }
}

function normalisedDoc(schema: Schema, value: unknown): string | null {
  const doc = docObject(value)
  const json = doc && schemaJson(schema, doc)
  return json && JSON.stringify({ ...json, content: withoutTrailingEmpty(json.content) })
}

/**
 * True when `current` and `next` are the same doc as `schema` reads them: block defaults
 * filled in, and one trailing empty paragraph ignored (#5669). UEditor sends such a copy
 * back on opening and on every content swap; `Blocks.vue` must not pass it on as an edit.
 * No schema, or a side the schema can't read → false, so the update is still emitted.
 */
export function isSameEditorDoc(schema: Schema | null, current: unknown, next: unknown): boolean {
  if (!schema) return false
  const a = normalisedDoc(schema, current)
  if (a === null) return false
  return a === normalisedDoc(schema, next)
}
