/**
 * The language a public address names (#4417).
 *
 * Public pages put the language after the team (`/acme/nl/about`), which no
 * @nuxtjs/i18n prefix strategy can express, so crouton runs i18n with
 * `no_prefix` and reads the language from the route's `[locale]` param itself.
 *
 * Returns the param only when it is a string that exactly matches one of the
 * configured locale codes, otherwise `null` — so `/acme/about` (param
 * `about`), a missing param, an array or a wrong-case `NL` never switch.
 */
export function localeFromRoute(
  params: Record<string, unknown> | undefined | null,
  localeCodes: readonly string[]
): string | null {
  const value = params?.locale
  if (typeof value !== 'string') return null
  return localeCodes.includes(value) ? value : null
}
