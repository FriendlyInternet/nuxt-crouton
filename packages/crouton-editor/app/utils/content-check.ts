/**
 * The pre-open content check (#4799).
 *
 * TipTap can't hold a node or mark its schema doesn't know. With the default
 * `enableContentCheck: false` it silently turns such a doc into an empty one,
 * and y-tiptap deletes every element the schema refuses straight out of the
 * shared live copy — even on a read-only editor. So before the block editor
 * attaches content or live editing, it runs this check against the editor's own
 * schema; on a failure it attaches nothing and shows the page read-only.
 *
 * Pure: no Vue, no editor instance — only a ProseMirror `Schema` and the input.
 */
import type { Schema } from '@tiptap/pm/model'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'

export interface ContentCheck {
  /** Node/mark type names the schema doesn't know — unique, in document order. */
  problems: string[]
  /** True when the content fits the schema, so the editor (and live editing) may attach. */
  attachCollab: boolean
  /** The JSON that was checked (the live copy converted), so a caller can show it read-only. */
  doc: Record<string, any> | null
}

/** Duck-typed Y.XmlFragment — `instanceof` fails across duplicate yjs copies. */
function isYXmlFragment(input: unknown): boolean {
  const v = input as { toArray?: unknown, toDOM?: unknown, insert?: unknown } | null
  return !!v && typeof v === 'object'
    && typeof v.toArray === 'function'
    && typeof v.toDOM === 'function'
    && typeof v.insert === 'function'
}

function toDoc(input: unknown): Record<string, any> | null {
  if (input === null || input === undefined || input === '') return null
  if (isYXmlFragment(input)) {
    // Needs no schema, so it keeps unknown elements instead of dropping them.
    const json = yXmlFragmentToProsemirrorJSON(input as any) as Record<string, any>
    return { ...json, type: json?.type ?? 'doc' }
  }
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input)
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      // Not TipTap JSON — outside this check.
      return null
    }
  }
  return typeof input === 'object' ? input as Record<string, any> : null
}

function collectUnknownNodeType(node: any, schema: Schema, out: string[]) {
  if (typeof node.type === 'string' && !schema.nodes[node.type] && !out.includes(node.type)) {
    out.push(node.type)
  }
}

function collectUnknownMarks(node: any, schema: Schema, out: string[]) {
  if (Array.isArray(node.marks)) {
    for (const mark of node.marks) {
      const name = typeof mark === 'string' ? mark : mark?.type
      if (typeof name === 'string' && !schema.marks[name] && !out.includes(name)) out.push(name)
    }
  }
}

function collectUnknown(node: any, schema: Schema, out: string[]) {
  if (!node || typeof node !== 'object') return
  collectUnknownNodeType(node, schema, out)
  collectUnknownMarks(node, schema, out)
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectUnknown(child, schema, out)
  }
}

/**
 * Decide whether `input` (TipTap JSON, a JSON string, or a Y.XmlFragment live copy)
 * can be opened in an editor built on `schema` without losing anything.
 *
 * Fails on ANY schema error — unknown nodes, unknown marks, wrong nesting — because
 * y-tiptap deletes content for all of them. Empty content always passes: a new page's
 * empty live copy (`{ type: 'doc', content: [] }`) would otherwise fail `doc`'s `block+`.
 */
export function checkEditorContent(schema: Schema, input: unknown): ContentCheck {
  const doc = toDoc(input)
  if (!doc || !Array.isArray(doc.content) || doc.content.length === 0) {
    return { problems: [], attachCollab: true, doc }
  }

  const problems: string[] = []
  collectUnknown(doc, schema, problems)

  let failed = false
  try {
    schema.nodeFromJSON(doc).check()
  } catch {
    failed = true
  }

  return { problems, attachCollab: problems.length === 0 && !failed, doc }
}
