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
