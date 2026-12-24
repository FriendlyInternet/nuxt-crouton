/**
 * startWidth (#5628) — the width the page editor's layout box opens at, from its own
 * measured width (`own`) and the layout's breakpoint points (`pointsOf`).
 *
 *  - Rounded DOWN first: a half pixel belongs to the smaller band.
 *  - Not measured yet (0) → the base at scale 1: shown 960, edits 960.
 *  - Under 480 (a phone): shown at its own width; an edit goes to the nearest point at or
 *    above it, but no higher than 479 — without one, to 479, so it counts for every phone.
 *  - Otherwise (a laptop): shown at `max(960, own)` (scaled down when narrower), an edit
 *    goes to the base, so a normal drag makes no breakpoint.
 *
 * Pure (no Vue, no DOM).
 */
import { WIDTH_BASE } from '../composables/useLayoutWidthEdit'

/** The widest phone width: an edit on a phone counts up to here. */
const PHONE_TOP = 479

export function startWidth(own: number, points: readonly number[]): { shown: number, edit: number } {
  const o = Math.floor(own)
  if (!(o > 0)) return { shown: WIDTH_BASE, edit: WIDTH_BASE }
  if (o <= PHONE_TOP) {
    const above = points.filter(p => p >= o && p <= PHONE_TOP).sort((a, b) => a - b)[0]
    return { shown: o, edit: above ?? PHONE_TOP }
  }
  return { shown: Math.max(WIDTH_BASE, o), edit: WIDTH_BASE }
}
