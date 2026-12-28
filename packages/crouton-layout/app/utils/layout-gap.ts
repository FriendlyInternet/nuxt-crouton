/**
 * The layout gap in px (#5851) — `--ui-layout-gap`, read as a length the browser has
 * already worked out. Never read the variable's own text: `getPropertyValue('--ui-layout-gap')`
 * is `calc(0.25rem * 3)`, which `parseFloat` turns into NaN. Instead read the `padding-left` of
 * an element that has `p-(--ui-layout-gap)`.
 */
import type { InjectionKey } from 'vue'

/** The gap before mount (server render) or when nothing can be read: Tailwind's `p-3`. */
export const LAYOUT_GAP_FALLBACK = 12

/**
 * « Already padded » (#5851): provided `true` by the outermost layout (and the side panel),
 * so a renderer below it never adds the layout padding a second time.
 */
export const LAYOUT_PADDED_KEY: InjectionKey<boolean> = Symbol('crouton-layout-padded')

/** The gap in px from `el`'s computed `padding-left` (`el` has `p-(--ui-layout-gap)`), else 12. */
// Read through `globalThis`: this file is also type-checked in server contexts with no DOM lib,
// where `window` / `getComputedStyle` are not declared names (server render: both absent → 12).
type ComputedStyleFn = (el: Element) => { paddingLeft: string }

export function readLayoutGap(el?: Element | null): number {
  const computedStyle = (globalThis as { getComputedStyle?: ComputedStyleFn }).getComputedStyle
  if (!el || typeof computedStyle !== 'function') return LAYOUT_GAP_FALLBACK
  const px = Number.parseFloat(computedStyle(el).paddingLeft)
  return Number.isFinite(px) ? px : LAYOUT_GAP_FALLBACK
}
