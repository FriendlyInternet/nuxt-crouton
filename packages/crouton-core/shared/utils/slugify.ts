/**
 * URL-safe slug transformation.
 * First drops accent marks (é → e), then converts text to lowercase, replaces
 * spaces/underscores with hyphens, removes special characters, and trims
 * leading/trailing hyphens.
 *
 * Shared between app and server — canonical implementation.
 *
 * @example slugify("Start Here!") // "start-here"
 * @example slugify("  Hello  World  ") // "hello-world"
 * @example slugify("Promenades en forêt") // "promenades-en-foret"
 */
export function slugify(text: string): string {
  return legacySlugify(text.normalize('NFD').replace(/\p{M}/gu, ''))
}

/**
 * Whether `value` is the slug of `label` — by today's rule, or by the old rule that dropped
 * accented letters entirely ("Forêt" → "fort"), so values stored before #5346 still count.
 *
 * @example isSlugOf("foret", "Forêt") // true
 * @example isSlugOf("fort", "Forêt") // true (made by the old rule)
 */
export function isSlugOf(value: string, label: string): boolean {
  return value === slugify(label) || value === legacySlugify(label)
}

// The rule before #5346 (accented letters removed, not decomposed). slugify applies it after
// dropping the marks; isSlugOf also applies it to the raw label to recognise old values.
function legacySlugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
