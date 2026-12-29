/**
 * The space between the parts of a bookings block (#5907): the layout's gap
 * (`--ui-layout-gap`, #5851) with its fallback, so an app without crouton-layout's
 * CSS gets the same 12 px. Bookings must not depend on crouton-layout, so it reads
 * the variable by name rather than importing it. Used only in inline styles.
 */
export const BOOKINGS_LAYOUT_GAP = 'var(--ui-layout-gap, calc(var(--spacing, 0.25rem) * 3))'
