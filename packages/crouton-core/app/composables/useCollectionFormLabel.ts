/**
 * Form labels in the site's language (#4768).
 *
 * - `formName(collection)` — the collection's singular name. When the collection
 *   config carries `labelSingular` (an i18n key) it is translated; a missing
 *   translation falls back to the English name derived from the key, never a raw key.
 *   Without `labelSingular` it is today's `collectionWithCapitalSingular` output.
 * - `formTitle(action, collection)` — `form.titles.<action>` with that name
 *   substituted, first letter upper-cased (Dutch puts the name first).
 *
 * Used by Form.vue's title and `CroutonFormActionButton`.
 */
export function useCollectionFormLabel() {
  const appConfig = useAppConfig()
  const { t } = useT()
  const { collectionWithCapitalSingular } = useFormatCollections()

  const singularKey = (collection: string): string =>
    String((appConfig.croutonCollections as Record<string, any> | undefined)?.[collection]?.labelSingular ?? '')

  const translatedName = (collection: string): string => {
    const fallback = collectionWithCapitalSingular(collection)
    const key = singularKey(collection)
    return key ? t(key, fallback) : fallback
  }

  const formName = (collection: string | null | undefined): string =>
    collection ? translatedName(collection) : ''

  const formTitle = (action: string, collection: string | null | undefined): string => {
    const s = t(`form.titles.${action}`, { collection: formName(collection) })
    return s.charAt(0).toUpperCase() + s.slice(1)
  }

  return { formName, formTitle }
}
