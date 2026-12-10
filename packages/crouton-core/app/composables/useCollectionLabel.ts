/** The label a collection is shown with everywhere in the admin (menu, page header, workspace): adminNav.label || displayName, translated; else the name without its layer prefix. */
export function useCollectionLabel() {
  const appConfig = useAppConfig()
  const { t } = useT()
  const { collectionWithCapital } = useFormatCollections()
  const registry = (appConfig.croutonCollections ?? {}) as Record<string, any>

  // First non-empty string among adminNav.label, displayName
  function configuredLabel(name: string): string {
    const config = Object(registry[name])
    const candidates: unknown[] = [Object(config.adminNav).label, config.displayName]
    return String(candidates.find(isText) ?? '')
  }

  function isText(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
  }

  // vue-i18n wraps missing keys in brackets — those count as "no translation"
  function isMissing(translated: string): boolean {
    return !translated || /^\[.*\]$/.test(translated)
  }

  function translateLabel(label: string): string {
    const translated = t(label)
    return isMissing(translated) ? label : translated
  }

  function collectionLabel(name: string): string {
    const label = configuredLabel(name)
    return label ? translateLabel(label) : collectionWithCapital(name)
  }

  return { collectionLabel }
}
