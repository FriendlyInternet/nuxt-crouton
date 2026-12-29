/**
 * Layout block registry types (Sprint 1, #704).
 *
 * A "layout block" is a component a package declares as *placeable* into a pane
 * layout. It mirrors `CroutonPageType`'s required trio (name/description/icon)
 * and, like page types and the TipTap content-block registry, carries the
 * component as an auto-imported NAME (string) resolved via `<component :is>` —
 * never a component object, never `resolveComponent()`.
 *
 * NB: distinct from `croutonBlocks` / `CroutonBlockDefinition` (the TipTap
 * rich-text content-block registry). Layout blocks are pane-placeable surfaces,
 * not editor nodes — hence a separate `croutonLayoutBlocks` registry.
 */

export interface CroutonLayoutBlockConfigField {
  /** Prop name passed to the block component. */
  name: string
  type: 'text' | 'number' | 'boolean' | 'select'
  /** Display label (i18n key or plain string). */
  label?: string
  required?: boolean
  /** Applied when the persisted value is missing or fails the type check. */
  default?: unknown
  /** Options for `select`. */
  options?: Array<{ label: string, value: string }>
}

/**
 * Fill/hug sizing descriptor (#986) — "the component decides its own size" as
 * declared data. Per axis: `fill` stretches to the pane, `hug` sizes to its own
 * content (a Top bar declares `height: 'hug'` → a short bar wherever it lands,
 * with no per-instance size UI). Qualitative intent, distinct from the px contract
 * (`minWidth` etc.) on the definition below; the renderer + `deriveSizing` read it.
 * Absent ⇒ `DEFAULT_BLOCK_SIZING` (width `fill`, height `hug` — Fit unless a block
 * says Fill, #5154).
 */
export type LayoutAxisSizing = 'fill' | 'hug'
export interface LayoutBlockSizing {
  width: LayoutAxisSizing
  height: LayoutAxisSizing
}
export const DEFAULT_BLOCK_SIZING: LayoutBlockSizing = { width: 'fill', height: 'hug' }

export interface CroutonLayoutBlockDefinition {
  id: string
  /** Display name — i18n key or plain string (mirror CroutonPageType). */
  name: string
  description: string
  /** Lucide icon, e.g. `i-lucide-list`. */
  icon: string
  /** Auto-imported component NAME for `<component :is>` (string, never an object). */
  component: string
  /** `compound` is parked (#708); blocks are atomic by default. */
  kind?: 'atomic' | 'compound'
  /** Grouping hint for the palette. */
  category?: string
  /** Default props merged under the user's config. */
  defaultConfig?: Record<string, unknown>
  /** User-editable props; the renderer passes ONLY these (validated) through. */
  configSchema?: CroutonLayoutBlockConfigField[]
  /**
   * Sizing contract (#710) — how the block behaves in a pane. All optional; a
   * block that declares nothing is fluid in width (minWidth 0) and as tall as its
   * content (height `hug`, no minHeight — #5154). The
   * panes renderer (#706) enforces the minimums at runtime; the viability
   * metric (`checkLayoutViability`) and the deterministic layout pass (#709)
   * read them to reason about whether an arrangement is good.
   */
  /** Minimum width in px below which the block breaks — the viability floor. */
  minWidth?: number
  /** Minimum height in px. */
  minHeight?: number
  /** Maximum width in px (the block shouldn't stretch past this). */
  maxWidth?: number
  /** Preferred size (percentage of its pane group) when first placed. */
  defaultSize?: number
  /** Width/height ratio, used when `resize: 'aspect'`. */
  aspect?: number
  /** How the pane may resize the block. Default `'free'`. */
  resize?: 'free' | 'fixed' | 'aspect'
  /** Information density hint for the block's own layout. */
  density?: 'compact' | 'comfortable' | 'spacious'
  /**
   * Fill/hug intent per axis (#986) — declared sizing the renderer + the composite
   * `deriveSizing` fold read. Absent ⇒ `DEFAULT_BLOCK_SIZING` (width `fill`,
   * height `hug`, #5154).
   */
  sizing?: LayoutBlockSizing
  /**
   * Bounded display-variant option list (#986) — the same closed set the
   * `configSchema` `variant` select carries, surfaced as a first-class field an
   * agent (or `resolveVariant`) reads directly without parsing `configSchema`.
   */
  variants?: string[]
  /**
   * Layout store source (`'id'` or `'id#copy'`) a leaf of this block reads when
   * the leaf names none (#5206). Filled in by crouton-layout's `makeLeaf` (on
   * place) and `withDefaultSources` (on show). Data stores come from
   * `defineCroutonLayoutStore`; this is not `useCroutonLayoutStore`.
   */
  source?: string
  /**
   * The layout store whose group this block may join when it is placed by the
   * page tools (#6011): `'bookings'`. Unlike `source`, it never starts a group on
   * its own — the leaf joins the first group of that store already in the tree,
   * or stays without a source. Read only by crouton-layout's `joinStoreGroups`.
   */
  joinsStore?: string
  /**
   * Openable (#5532): the block is useful on its own, with its default settings, when
   * opened from a button (crouton-pages' button row « Bloc » mode opens it in the side
   * panel). Absent = not offered.
   */
  openable?: boolean
}

export type CroutonLayoutBlockRegistry = Record<string, CroutonLayoutBlockDefinition>
