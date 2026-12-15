/**
 * Provides `$croutonActivitySheet` (`{ open, isOpen }`) so crouton-auth's user pill
 * "See all activity" opens the activity list over the page instead of leaving it
 * (#5195). crouton-auth reads it optionally and never imports crouton-events; the
 * type lives in crouton-auth's `userPillExtras.ts`. Nothing runs until a click.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const { open, isOpen } = useActivitySheet()
  nuxtApp.provide('croutonActivitySheet', { open, isOpen })
})
