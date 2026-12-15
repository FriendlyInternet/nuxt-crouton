/**
 * Composable for accessing registered Crouton collections for admin navigation.
 *
 * Reads from app.config.croutonCollections and returns navigation-ready items
 * filtered by adminNav.enabled, grouped by kind, and sorted by adminNav.order;
 * collections with adminNav.topLevel are left out of the kind groups and
 * returned in topLevelCollections.
 *
 * @example
 * ```typescript
 * const { adminCollections, collectionsByKind, topLevelCollections } = useCroutonCollectionsNav()
 *
 * // Flat list (backwards-compatible):
 * // [{ name: 'blogPosts', label: 'Blog Posts', icon: 'i-lucide-database', order: 99, kind: 'content', topLevel: false }]
 *
 * // Grouped by kind:
 * // { content: [...], media: [...], data: [...] }
 * ```
 */
export function useCroutonCollectionsNav() {
  const appConfig = useAppConfig()
  const { collectionLabel } = useCollectionLabel()

  type CollectionKind = 'data' | 'content' | 'media'

  interface CollectionNavItem {
    name: string
    label: string
    icon: string
    order: number
    kind: CollectionKind
    /** adminNav.topLevel — shown as its own entry in the app area, not in its kind group */
    topLevel: boolean
  }

  /** Kind metadata for sidebar grouping */
  const kindMeta: Record<CollectionKind, { label: string; icon: string; order: number }> = {
    content: { label: 'Content', icon: 'i-lucide-file-text', order: 1 },
    media: { label: 'Media', icon: 'i-lucide-image', order: 2 },
    data: { label: 'Collections', icon: 'i-lucide-database', order: 3 },
  }

  /**
   * All collections configured for admin navigation.
   * Filtered to exclude collections where adminNav.enabled === false.
   * Sorted by adminNav.order (default: 99) then alphabetically.
   */
  const adminCollections = computed<CollectionNavItem[]>(() => {
    const collections = (appConfig.croutonCollections || {}) as Record<string, any>

    return Object.entries(collections)
      .filter(([_, config]) => {
        // Include by default unless explicitly disabled
        return config?.adminNav?.enabled !== false
      })
      .map(([name, config]) => ({
        name,
        label: collectionLabel(name),
        icon: config.adminNav?.icon || 'i-lucide-database',
        order: config.adminNav?.order ?? 99,
        kind: (config.kind || 'data') as CollectionKind,
        topLevel: config.adminNav?.topLevel === true
      }))
      .sort((a, b) => {
        // First sort by order
        if (a.order !== b.order) {
          return a.order - b.order
        }
        // Then alphabetically by label
        return a.label.localeCompare(b.label)
      })
  })

  /**
   * Collections grouped by kind, with only non-empty groups returned.
   * Each group has metadata (label, icon) and sorted collection items.
   * Top-level collections (adminNav.topLevel) are left out.
   */
  const collectionsByKind = computed(() => {
    const groups: { kind: CollectionKind; label: string; icon: string; items: CollectionNavItem[] }[] = []

    for (const [kind, meta] of Object.entries(kindMeta) as [CollectionKind, typeof kindMeta[CollectionKind]][]) {
      const items = adminCollections.value.filter(c => c.kind === kind && !c.topLevel)
      if (items.length > 0) {
        groups.push({ kind, label: meta.label, icon: meta.icon, items })
      }
    }

    // Sort groups by their defined order
    groups.sort((a, b) => kindMeta[a.kind].order - kindMeta[b.kind].order)

    return groups
  })

  /**
   * Collections with adminNav.topLevel — each is its own entry in the app area
   * (after the collection groups), sorted like adminCollections.
   */
  const topLevelCollections = computed(() => adminCollections.value.filter(c => c.topLevel))

  /**
   * Check if any collections are available for admin navigation.
   */
  const hasCollections = computed(() => adminCollections.value.length > 0)

  return {
    adminCollections,
    collectionsByKind,
    topLevelCollections,
    kindMeta,
    hasCollections
  }
}

export default useCroutonCollectionsNav
