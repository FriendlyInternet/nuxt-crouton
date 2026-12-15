/**
 * useActiveLayoutInserter (#5091) — the editable `CroutonLayout` you are working in,
 * published so a list outside the layout (crouton-pages' workspace Blocks panel) can show
 * its blocks, add one, or start a drag that the layout's pane drop zones accept.
 *
 * Client-only module state (a `shallowRef`, not `useState`: it holds functions), the same
 * shape as crouton-editor's `useActiveBlockInserter` — but crouton-layout types only.
 * A layout registers while `editable && inserterActive`; the last one turned on wins. It
 * unregisters when either turns false or on unmount — clearing only if still the active one.
 *
 * `panelPresent` is set by the outside list on mount/unmount, so a layout can hide its own
 * inner palette only where that list exists (never on a phone, where it is not mounted).
 */
import { computed, readonly, ref, shallowRef } from 'vue'
import type { LayoutNode } from '@fyit/crouton-core/app/types/layout'
import { getNode, type DropEdge, type NodePath } from '../utils/layout-edit'

export interface LayoutInserterItem {
  id: string
  name: string
  icon: string
  description: string
}

export interface LayoutInserterRegistration {
  id: symbol
  items: () => LayoutInserterItem[]
  add: (blockId: string) => void
  /** Place `blockId` at `path`/`edge` — exactly what a laptop drop on that zone does (#5188). */
  drop: (path: NodePath, blockId: string, edge: DropEdge) => void
  setDragging: (on: boolean) => void
}

const current = shallowRef<LayoutInserterRegistration | null>(null)
const panelPresent = ref(false)

/** Make `reg` the active layout inserter (the last one turned on wins). */
export function registerLayoutInserter(reg: LayoutInserterRegistration): void {
  if (import.meta.server) return
  current.value = reg
}

/** Clear the active layout inserter, but only when `id` is still the active one. */
export function unregisterLayoutInserter(id: symbol): void {
  if (current.value?.id === id) current.value = null
}

/** The outside Blocks panel says whether it is mounted. */
export function setLayoutPanelPresent(on: boolean): void {
  panelPresent.value = on
}

/**
 * Where `add` places a block. Empty layout → the root, `center`. A selected pane that
 * exists → to its right. Otherwise → to the right of the whole layout. Never `center` on
 * a layout that has blocks: `dropBlock` would replace that block (or do nothing).
 */
export function layoutAddTarget(
  root: LayoutNode | null,
  selectedPath: NodePath | null,
): { path: NodePath, edge: DropEdge } {
  if (root === null) return { path: [], edge: 'center' }
  if (selectedPath && getNode(root, selectedPath)) return { path: selectedPath, edge: 'right' }
  return { path: [], edge: 'right' }
}

export function useActiveLayoutInserter() {
  const active = computed(() => !!current.value)
  const items = computed<LayoutInserterItem[]>(() => current.value?.items() ?? [])

  /** Add `blockId` to the active layout. False when there is none. */
  function add(blockId: string): boolean {
    const reg = current.value
    if (!reg) return false
    reg.add(blockId)
    return true
  }

  /** Drop `blockId` at `path`/`edge` in the active layout. False when there is none. */
  function drop(path: NodePath, blockId: string, edge: DropEdge): boolean {
    const reg = current.value
    if (!reg) return false
    reg.drop(path, blockId, edge)
    return true
  }

  /** Show/hide the active layout's pane drop zones for a drag started outside it. */
  function setDragging(on: boolean): void {
    current.value?.setDragging(on)
  }

  return { active, items, add, drop, setDragging, panelPresent: readonly(panelPresent) }
}
