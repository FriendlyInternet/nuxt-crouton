/**
 * #5418 diagnostic — remove in Part 2.
 *
 * Temporary logging of every write to a layout box's `layout` attribute, so the owner's
 * one quick tap on a real iPhone shows which write undoes the add. Each line is a single
 * `console.info` string so the preview's console sender stores it as readable text.
 * No behaviour change.
 */
import type { Editor } from '@tiptap/core'

const PREFIX = '[layout-write #5418] ' // #5418 diagnostic — remove in Part 2

const tags = new WeakMap<object, string>() // #5418 diagnostic — remove in Part 2
let counter = 0 // #5418 diagnostic — remove in Part 2
const watched = new WeakSet<object>() // #5418 diagnostic — remove in Part 2

/** A short stable id per editor (`ed1`, `ed2`…). */ // #5418 diagnostic — remove in Part 2
export function editorTag(editor: object | null | undefined): string {
  if (!editor) return 'ed?'
  let tag = tags.get(editor)
  if (!tag) {
    tag = `ed${++counter}`
    tags.set(editor, tag)
  }
  return tag
}

/** Whether an element is laid out (a hidden copy has no client rects). */ // #5418 diagnostic — remove in Part 2
export function isVisible(el: Element | null | undefined): boolean {
  return !!el && el.getClientRects().length > 0
}

type AnyNode = { type?: string, blockId?: string, children?: AnyNode[], layout?: { root?: AnyNode } } | null | undefined

/** The blockIds of a layout tree (or its root node), depth first. */ // #5418 diagnostic — remove in Part 2
export function leafIds(root: unknown): string[] {
  const out: string[] = []
  const walk = (n: AnyNode) => {
    if (!n || typeof n !== 'object') return
    if (n.type === 'leaf') {
      out.push(String(n.blockId))
      return
    }
    if (n.type === 'nested') {
      walk(n.layout?.root)
      return
    }
    n.children?.forEach(walk)
  }
  const r = root as { root?: AnyNode } & AnyNode
  walk(r && typeof r === 'object' && 'root' in r ? r.root : r)
  return out
}

/** Write one diagnostic line. */ // #5418 diagnostic — remove in Part 2
export function logLayout(event: string, extra: Record<string, unknown> = {}): void {
  try {
    const t = typeof performance !== 'undefined' ? Math.round(performance.now()) : 0
    console.info(PREFIX + JSON.stringify({ t, event, ...extra }))
  } catch {
    // diagnostics must never break the editor
  }
}

type PMNode = { type: { name: string }, attrs: Record<string, unknown>, descendants: (fn: (n: PMNode) => boolean | void) => void }

function paneLayouts(doc: PMNode): unknown[] {
  const out: unknown[] = []
  doc.descendants((n) => {
    if (n.type.name === 'paneBlock') out.push(n.attrs.layout ?? null)
  })
  return out
}

/**
 * Once per editor: log every transaction that changes a `paneBlock`'s `layout`,
 * tagged `local`, `sync` (from the shared document) or `undo`.
 */ // #5418 diagnostic — remove in Part 2
export function watchEditorLayouts(editor: Editor | null | undefined): void {
  if (!editor || watched.has(editor)) return
  watched.add(editor)
  editor.on('transaction', ({ transaction: tr }) => {
    try {
      if (!tr.docChanged) return
      const before = paneLayouts(tr.before as unknown as PMNode)
      const after = paneLayouts(tr.doc as unknown as PMNode)
      if (JSON.stringify(before) === JSON.stringify(after)) return
      const meta = tr.getMeta('y-sync$') as { isChangeOrigin?: boolean, isUndoRedoOperation?: boolean } | undefined
      const event = meta?.isUndoRedoOperation ? 'undo' : meta?.isChangeOrigin ? 'sync' : 'local'
      logLayout(event, {
        ed: editorTag(editor),
        visible: isVisible(editor.view?.dom as Element | undefined),
        beforeLeaves: before.map(l => leafIds(l).length).reduce((a, b) => a + b, 0),
        leaves: after.map(l => leafIds(l).length).reduce((a, b) => a + b, 0),
        blockIds: after.map(l => leafIds(l))
      })
    } catch {
      // diagnostics must never break the editor
    }
  })
}
