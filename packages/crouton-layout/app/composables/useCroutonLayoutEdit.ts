import type { InjectionKey, Ref } from 'vue'
import type { NodePath, DropEdge } from '../utils/layout-edit'
import type { RowChildAs } from '../utils/layout-sizes'

/**
 * The edit API the editable `CroutonLayout` provides to every recursive
 * `CroutonLayoutEditorPane` (Sprint 3, #706). Panes are addressed by a
 * `NodePath` and call these directly (provide/inject) instead of bubbling a
 * stack of events through the recursion.
 */
export interface LayoutEditApi {
  /** True while a block is being dragged from the palette (reveals drop zones). */
  dragging: Ref<boolean>
  /** The currently selected leaf path (serialized `a.b.c`), or null. */
  selectedPath: Ref<string | null>
  /** Drop a block onto the pane at `path` along `edge` (splits / swaps / seeds). */
  drop: (path: NodePath, blockId: string, edge: DropEdge) => void
  /** Remove the pane at `path` (collapses its parent split). */
  remove: (path: NodePath) => void
  /**
   * Persist USplitter resize results for the split at `path`. `as` (#5795, the page editor's
   * row): per child, `'block'` / `'button'` as the drag leaves it (none for a sub-split, a
   * nested box or a folded block) — a drag can fold a block into its button and back.
   */
  resize: (path: NodePath, sizes: number[], as?: readonly RowChildAs[]) => void
  /** Select the leaf at `path` (opens its config panel). */
  select: (path: NodePath) => void
  /**
   * The blocks folded at the width the editor shows (#5628): their pane stays drawn with a
   * « Replié » badge. Optional, so a host without widths provides none.
   */
  folded?: Readonly<Ref<readonly string[]>>
  /**
   * The pane ids / block ids drawn as a button at the shown width (#5735): such a leaf draws
   * an inert `CroutonLayoutBlockButton` in its pane. Optional, like `folded`.
   */
  buttons?: Readonly<Ref<readonly string[]>>
  /**
   * Whether a drag may fold a block into its button (#6122). `false` in a saved block's own
   * editor (one arrangement for all widths): no child is collapsible and `resize` gets no
   * `as`. Omitted: true.
   */
  canFold?: boolean
}

export const LAYOUT_EDIT_KEY: InjectionKey<LayoutEditApi> = Symbol('crouton-layout-edit')

/** Serialize/parse a NodePath as the `selectedPath` string key. */
export const pathKey = (path: NodePath): string => path.join('.')
export const parsePathKey = (key: string): NodePath =>
  key === '' ? [] : key.split('.').map(Number)
