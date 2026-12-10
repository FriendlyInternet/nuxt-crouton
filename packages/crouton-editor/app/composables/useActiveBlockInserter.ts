/**
 * useActiveBlockInserter (#5060) — the editable `CroutonEditorBlocks` you are writing in,
 * published so a list outside the editor (crouton-pages' workspace Blocks panel) can show
 * its blocks and insert at its cursor.
 *
 * Client-only module state (a `shallowRef`, not `useState`: it holds functions). An editor
 * registers on mount when none is active, and again on focus (the last focused wins); it
 * unregisters on unmount or when it becomes read-only — clearing only if it is still the
 * active one.
 */
import { computed, shallowRef } from 'vue'
import { insertBlockFromList } from '../utils/block-inserter'
import type { BlockHandlers, BlockSuggestionItem, InsertableEditor } from '../utils/block-inserter'

export interface BlockInserterRegistration {
  id: symbol
  items: () => BlockSuggestionItem[]
  editor: () => InsertableEditor | null | undefined
  handlers: () => BlockHandlers
}

const current = shallowRef<BlockInserterRegistration | null>(null)

/**
 * Make `reg` the active inserter. With `force: false` it only takes the slot when it is
 * empty (an editor mounting next to an already active one doesn't steal it).
 */
export function registerBlockInserter(reg: BlockInserterRegistration, { force = false }: { force?: boolean } = {}): void {
  if (import.meta.server) return
  if (!force && current.value && current.value.id !== reg.id) return
  current.value = reg
}

/** Clear the active inserter, but only when `id` is still the active one. */
export function unregisterBlockInserter(id: symbol): void {
  if (current.value?.id === id) current.value = null
}

export function useActiveBlockInserter() {
  const active = computed(() => !!current.value && !!current.value.editor()?.isEditable)
  const items = computed<BlockSuggestionItem[]>(() => current.value?.items() ?? [])

  /** Insert `item` at the active editor's cursor. False when there is none or it is read-only. */
  function insert(item: BlockSuggestionItem): boolean {
    const reg = current.value
    if (!reg) return false
    return insertBlockFromList(reg.editor(), item, reg.handlers())
  }

  return { active, items, insert }
}
