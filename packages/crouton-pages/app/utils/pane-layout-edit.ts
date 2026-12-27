/**
 * Pane block "Edit layout" helpers (#4762) — pure, no Nuxt auto-imports.
 *
 * `seedPaneLayout` turns a pane block's untrusted `attrs.layout` into the working
 * copy the full-screen editor edits: validated by crouton-core's shape gate and
 * deep-copied, so the editor never mutates the document until Done. The gate keeps
 * `breakpoints`, `sources` and each leaf's `source` / `config` / `collapse`. A saved
 * fold is then read as a button at the same widths (`foldsToButtons`, #5832), so
 * Done without a change still compares equal to this seed and writes nothing.
 *
 * `isSameLayout` lets Done skip the write when nothing changed (so the page does
 * not turn "changed"). It is a key-order-insensitive deep-equal: the sanitizer
 * rebuilds leaves with its own key order, so a string compare would lie.
 */
import { toRaw } from 'vue'
import type { LayoutTree } from '@fyit/crouton-core/app/types/layout'
import { sanitizeLayoutTree } from '@fyit/crouton-core/app/utils/layout-tree'
import { foldsToButtons } from '@fyit/crouton-layout/app/utils/layout-folds'

/** A validated deep copy of a pane block's layout, or `null` when there is none to edit. */
export function seedPaneLayout(input: unknown): LayoutTree | null {
  // Deep copy via JSON: the inline composer writes back a plain tree that still
  // holds Vue Proxies (a leaf's `config`), which structuredClone refuses (#5382);
  // a layout tree is JSON data (saved as JSON in page content), and JSON.stringify
  // reads through Proxies at any depth.
  const tree = foldsToButtons(sanitizeLayoutTree(toRaw(input)))
  return tree ? JSON.parse(JSON.stringify(tree)) as LayoutTree : null
}

type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null
}

// An explicit `undefined` key counts as absent (JSON drops it on save).
function definedKeys(o: Obj): string[] {
  return Object.keys(o).filter(k => o[k] !== undefined)
}

function arraysEqual(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
}

function objectsEqual(a: Obj, b: Obj): boolean {
  const ak = definedKeys(a)
  return ak.length === definedKeys(b).length && ak.every(k => deepEqual(a[k], b[k]))
}

function containersEqual(a: object, b: object): boolean {
  const aIsArray = Array.isArray(a)
  if (aIsArray !== Array.isArray(b)) return false
  return aIsArray ? arraysEqual(a as unknown[], b as unknown[]) : objectsEqual(a as Obj, b as Obj)
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  return isObj(a) && isObj(b) && containersEqual(a, b)
}

/** True when two layouts hold the same data, regardless of key order. */
export function isSameLayout(a: LayoutTree | null | undefined, b: LayoutTree | null | undefined): boolean {
  return deepEqual(a ?? null, b ?? null)
}
