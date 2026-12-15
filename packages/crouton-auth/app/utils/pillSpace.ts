/**
 * The space a fixed user pill takes at the bottom of the screen (#5077).
 *
 * Returns the CSS that sets `--crouton-pill-space` on `:root`, so every page
 * panel and every slide-over teleported to `<body>` can use it as end padding.
 * Fixed values per state — nothing is measured. Keep the numbers in step with
 * the pill's bottom offsets in `components/Crouton/UserPill.vue`:
 * below `lg` 3.5rem, below `sm` 2.75rem (no 12px floor there), plus the part of
 * the home-indicator inset the pill sits above. From `lg` up the pill floats
 * over the sidebar, so the space is 0px.
 */
export type PillSpaceState = 'shown' | 'hidden'

const SAFE_AREA = 'max(0px, calc(env(safe-area-inset-bottom) - 1.25rem))'

export function pillSpaceCss(state: PillSpaceState): string {
  const base = ':root{--crouton-pill-space:0px}'
  if (state === 'hidden') return base
  return base
    + `@media (width < 64rem){:root{--crouton-pill-space:calc(3.5rem + ${SAFE_AREA})}}`
    + `@media (width < 40rem){:root{--crouton-pill-space:calc(2.75rem + ${SAFE_AREA})}}`
}
