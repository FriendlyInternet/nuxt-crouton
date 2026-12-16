/**
 * Layout box height (#5286) — the one rule the published page (`Blocks/Render/PaneBlock.vue`)
 * and the editor (`Blocks/Views/PaneBlockView.vue`) share. A box's `attrs.height` is either
 * a pixel height (160–2000, default 480), `'screen'`: 90 % of the visible screen, at
 * least 320 px, or `'content'`: no fixed height — the box grows with its content and the
 * page itself scrolls.
 */
export const PANE_HEIGHT_DEFAULT = 480
export const PANE_HEIGHT_SCREEN = 'max(320px, 90svh)'

const PX_MIN = 160
const PX_MAX = 2000

// Only numbers and numeric strings count as a pixel height (a page saved before
// #5286 may hold '600'); anything else reads as NaN.
const TO_NUMBER: Record<string, (v: unknown) => number> = {
  number: v => v as number,
  string: v => ((v as string).trim() ? Number(v) : Number.NaN)
}

/** A pixel height in 160–2000, or null (missing/invalid/'screen'). */
export function paneBlockPx(height: unknown): number | null {
  const h = (TO_NUMBER[typeof height] ?? (() => Number.NaN))(height)
  // NaN never equals itself, so the clamp check also rejects it.
  return h === Math.min(Math.max(h, PX_MIN), PX_MAX) ? h : null
}

/** A box on « Grow with content » (`'content'`) has no fixed height. */
export function paneBlockGrows(height: unknown): boolean {
  return height === 'content'
}

/**
 * CSS height for a layout box — the one rule the published page and the editor share.
 * `undefined` for `'content'`: no fixed height (the editor keeps its own editing height).
 */
export function paneBlockHeightStyle(height: unknown): string | undefined {
  if (paneBlockGrows(height)) return undefined
  if (height === 'screen') return PANE_HEIGHT_SCREEN
  return `${paneBlockPx(height) ?? PANE_HEIGHT_DEFAULT}px`
}
