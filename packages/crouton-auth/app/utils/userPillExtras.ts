import type { ComputedRef } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'

/**
 * Put optional extra menu groups (another package's rows, e.g. crouton-feedback's
 * "Developer" slide-out, #4686) just above the sign-out group — the last group in
 * both the member and the helper (PIN) menu. No extras → `groups` unchanged.
 */
export function insertPillExtras(
  groups: DropdownMenuItem[][],
  extras?: DropdownMenuItem[][] | null
): DropdownMenuItem[][] {
  if (!extras?.length || !groups.length) return groups
  return [...groups.slice(0, -1), ...extras, groups[groups.length - 1]!]
}

declare module '#app' {
  interface NuxtApp {
    /**
     * Optional extra groups for the initials menu (`CroutonUserPill`), provided by
     * another package without crouton-auth importing it (#4686).
     */
    $croutonUserPillExtras?: ComputedRef<DropdownMenuItem[][]>
    /** Opens the activity list over the page; provided by crouton-events (#5195). Absent → "See all" is a link. */
    $croutonActivitySheet?: { open: () => void, isOpen: ComputedRef<boolean> }
  }
}
