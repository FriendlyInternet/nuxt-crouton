// Plain .js on purpose (#4845): `queryRegistry` is auto-imported by Nitro only
// when the app has generated server/utils/crouton-query-registry.ts. TypeScript
// does not check .js, so this needs no `declare` (unimport 7 treats a `declare`
// as a local name and skips the import) and no TypeScript suppression comment.
// Not in server/utils/, so it is not itself auto-imported.

/**
 * The app's generated query registry, or null when the app has none.
 * @returns {Record<string, unknown> | null}
 */
export function appQueryRegistry() {
  return typeof queryRegistry !== 'undefined' ? queryRegistry : null
}
