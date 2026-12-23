/**
 * Stored HTML on sites with live co-editing (#5660).
 *
 * #5615 taught the block editor to open content stored as HTML or plain text by
 * converting it with the running editor's schema. With co-editing on, the editor
 * reads the live copy instead, and the live copy used to be filled with
 * `JSON.parse` only — HTML threw, the live copy stayed empty, and Save then wrote
 * that empty doc over the stored text.
 *
 * Pure (no Vue, no editor instance): the page editor (`Workspace/Editor.vue`)
 * hands in the translations, the schema of a real editor (`Editor/SchemaProbe.vue`)
 * and a "does this language's live copy already hold content" check.
 *
 * - `planLiveCopyFill` — what to fill, or "hold": when one language can't be
 *   converted without losing it, the whole page opens without the live copy for
 *   this load (one live copy object serves every language).
 * - `savedForCompare` — the "not saved" baseline, converted the same way, so a
 *   live copy filled from converted HTML does not read as unsaved.
 * - `collabContentForSave` — what Save takes from the live copy; nothing while held.
 *
 * Contract: `test/live-copy-html.test.ts`.
 */
import type { Schema } from '@tiptap/pm/model'
import { isMarkupString, toEditorDoc } from '@fyit/crouton-editor/app/utils/editor-doc'

export type LiveCopyFillPlan =
  | { needsSchema: true }
  | { needsSchema: false, held: boolean, fills: Array<{ locale: string, doc: unknown }> }

type Translations = Record<string, { content?: unknown } | null | undefined>

/**
 * Plan the once-per-load fill of the live copy from the stored translations.
 * Returns `needsSchema` when a language holds markup and no schema is known yet.
 */
export function planLiveCopyFill(
  translations: Translations,
  schema: Schema | null,
  liveHasContent: (locale: string) => boolean,
): LiveCopyFillPlan {
  const fills: Array<{ locale: string, doc: unknown }> = []
  let held = false
  for (const [locale, data] of Object.entries(translations ?? {})) {
    const value = data?.content
    if (!value) continue
    if (typeof value === 'object') {
      fills.push({ locale, doc: value })
      continue
    }
    if (typeof value !== 'string') continue
    if (!isMarkupString(value)) {
      // A JSON doc string — today's path, unchanged
      try {
        fills.push({ locale, doc: JSON.parse(value) })
      } catch {
        // Not reachable: isMarkupString is false only for parseable JSON objects
      }
      continue
    }
    if (!schema) return { needsSchema: true }
    // Another window already filled this language: converting again changes nothing
    if (liveHasContent(locale)) continue
    try {
      const { doc, lost } = toEditorDoc(value, schema)
      if (lost) held = true
      else fills.push({ locale, doc })
    } catch {
      held = true
    }
  }
  return { needsSchema: false, held, fills: held ? [] : fills }
}

/** The saved content as the live copy would hold it: stored markup converted with `schema`. */
export function savedForCompare(saved: unknown, schema: Schema | null): unknown {
  if (!schema || !isMarkupString(saved)) return saved
  try {
    return toEditorDoc(saved, schema).doc
  } catch {
    return saved
  }
}

export interface LiveContentSource {
  getActiveFragments: () => Array<{ locale: string }>
  getContentJson: (locale: string) => unknown
}

/** Live content Save puts over the stored content (locale → TipTap JSON), or null for none. */
export function collabContentForSave(opts: {
  held: boolean
  showBlockEditor: boolean
  source: LiveContentSource | null | undefined
}): Record<string, unknown> | null {
  const { held, showBlockEditor, source } = opts
  if (held || !source || !showBlockEditor) return null
  return Object.fromEntries(
    source.getActiveFragments().map(({ locale }) => [locale, source.getContentJson(locale)]),
  )
}
