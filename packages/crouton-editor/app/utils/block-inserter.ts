/**
 * Block inserter helpers (#4614) — the pure logic behind the « + » insert buttons in
 * CroutonEditorBlocks: when the empty-line « + » shows, how the block list is grouped
 * and searched (shared with the « / » menu so both lists stay identical), where a block
 * chosen from the phone sheet lands, and the order of the steps when a row is chosen.
 */
import { TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'

export interface BlockSuggestionItem {
  /** Block type name (e.g., 'heroBlock') */
  type: string
  /** Display label in menu */
  label: string
  /** Description shown in menu */
  description?: string
  /** Icon name (e.g., 'i-lucide-layout-template') */
  icon?: string
  /** Category for grouping */
  category?: string
  /** TipTap command name (e.g., 'insertHeroBlock') */
  command: string
}

export interface BlockInserterGroup {
  category: string
  items: BlockSuggestionItem[]
}

/**
 * Show the empty-line « + » only when the editor is editable and focused, the
 * selection is a collapsed cursor, and it sits in an empty paragraph.
 */
export function shouldShowInsertButton(
  state: EditorState,
  { editable, focused }: { editable: boolean, focused: boolean }
): boolean {
  return editable && focused && isCursorInEmptyParagraph(state)
}

/** A collapsed cursor whose parent is a paragraph with no content. */
function isCursorInEmptyParagraph(state: EditorState): boolean {
  const { empty, $from } = state.selection
  return empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0
}

/**
 * Case-insensitive match on a block name: the query's letters must appear in the name
 * in order (so « img » finds « Image »). Spaces in the query are ignored.
 */
export function matchesBlockQuery(label: string, query: string): boolean {
  const needle = query.toLowerCase().replace(/\s+/g, '')
  if (!needle) return true
  const hay = label.toLowerCase()
  let at = 0
  for (const ch of needle) {
    at = hay.indexOf(ch, at)
    if (at === -1) return false
    at++
  }
  return true
}

/**
 * Group block items by category in first-seen order (missing category → 'Blocks'),
 * optionally filtered by `matchesBlockQuery` on the label. Empty groups are dropped.
 * The « / » menu and the phone sheet both use this, so they show the same list.
 */
export function buildInserterGroups(items: BlockSuggestionItem[], query = ''): BlockInserterGroup[] {
  const groups = new Map<string, BlockSuggestionItem[]>()
  for (const item of items.filter(i => matchesBlockQuery(i.label, query))) {
    groupFor(groups, categoryOf(item)).push(item)
  }
  return [...groups].map(([category, list]) => ({ category, items: list }))
}

function categoryOf(item: BlockSuggestionItem): string {
  return item.category || 'Blocks'
}

function groupFor(groups: Map<string, BlockSuggestionItem[]>, category: string): BlockSuggestionItem[] {
  const existing = groups.get(category)
  if (existing) return existing
  const created: BlockSuggestionItem[] = []
  groups.set(category, created)
  return created
}

/**
 * Make an empty line to insert into. Returns null when the cursor is already in an
 * empty paragraph; otherwise a transaction that adds an empty paragraph right after the
 * top-level block holding the cursor and puts the cursor in it (« insert below »).
 */
export function insertTargetTransaction(state: EditorState): Transaction | null {
  const paragraph = state.schema.nodes.paragraph
  if (!paragraph || isCursorInEmptyParagraph(state)) return null
  const pos = endOfTopLevelBlock(state)
  const tr = state.tr.insert(pos, paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, pos + 1))
  return tr
}

/** Position right after the top-level block holding the cursor (doc end if none). */
function endOfTopLevelBlock(state: EditorState): number {
  const { $from } = state.selection
  return $from.depth >= 1 ? $from.after(1) : state.doc.content.size
}

/**
 * Choosing a row in the sheet: make the target line, run the item's command once,
 * then close the sheet — in that order.
 */
export function chooseInserterItem(
  item: BlockSuggestionItem,
  { prepare, execute, close }: { prepare: () => void, execute: (command: string) => void, close: () => void }
): void {
  prepare()
  execute(item.command)
  close()
}
