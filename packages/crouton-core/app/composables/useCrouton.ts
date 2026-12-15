// v1.0.2 - Removed debug console.log statements for production
/**
 * useCrouton - Modal and form state management
 *
 * NOTE: This composable manages modal/form UI state. Pagination state was
 * extracted into `useCroutonPagination()` — the methods are still surfaced
 * here for backward compat with consumers that grab everything off useCrouton.
 *
 * For data operations, use:
 * - useCollectionQuery() for fetching data
 * - useCollectionMutation() for create/update/delete
 */

// Type definitions - exported for use in components
export type CroutonAction = 'create' | 'update' | 'delete' | 'view' | undefined
export type LoadingState = 'notLoading' | 'create_send' | 'update_send' | 'delete_send' | 'view_send' | 'create_open' | 'update_open' | 'delete_open' | 'view_open'

export interface CroutonState {
  id: string
  action: CroutonAction
  collection: string | null
  activeItem: any
  items: any[]
  loading: LoadingState
  isOpen: boolean
  // 'block' = a layout block shown in a CroutonPanel. Form.vue doesn't draw it,
  // but it shares the stack's depth limit, level count and close order (#4988).
  containerType: 'slideover' | 'modal' | 'dialog' | 'inline' | 'block'
  isExpanded?: boolean // Track expand state for slideovers
  title?: string // Panel title for 'block' entries
  // Set by the crouton-keep-open plugin right after a successful update of the item
  // this side panel edits; the next no-argument close() keeps it open once (#5079).
  justSaved?: boolean
}

export default function () {
  const route = useRoute()
  const { getTeamId } = useTeamContext()

  // Pagination methods are owned by useCroutonPagination — re-exposed here
  // for backward compat with existing call sites that destructure them off useCrouton().
  const { pagination, setPagination, getPagination, getDefaultPagination } = useCroutonPagination()

  // useState - now using array of states for multiple slideovers
  const croutonStates = useState<CroutonState[]>('croutonStates', () => [])
  const MAX_DEPTH = 5 // Maximum nesting depth

  // Computed values for backward compatibility
  // Block entries don't count: ⌘N / ⌘⌫ behave as before while only a block panel is open
  const showCrouton = computed(() => croutonStates.value.some((s: CroutonState) => s.containerType !== 'block'))
  const loading = computed(() => croutonStates.value[croutonStates.value.length - 1]?.loading || 'notLoading')
  const action = computed(() => croutonStates.value[croutonStates.value.length - 1]?.action || undefined)
  const activeCollection = computed(() => croutonStates.value[croutonStates.value.length - 1]?.collection || null)
  const items = computed(() => croutonStates.value[croutonStates.value.length - 1]?.items || [])
  const activeItem = computed(() => croutonStates.value[croutonStates.value.length - 1]?.activeItem || {})

  const warnMaxDepth = (): void => {
    const notify = useNotify()
    const { t } = useT()
    notify.warning(t('form.maxDepthTitle'), { description: t('form.maxDepthDescription', { count: MAX_DEPTH }) })
  }

  /**
   * Push a 'block' entry (a layout block shown in a CroutonPanel) onto the stack.
   * Returns its id, or null (with the max-depth warning) when the stack is full.
   * The caller closes it with close(id) and removes it with removeState(id).
   */
  const openBlockPanel = (title: string): string | null => {
    if (croutonStates.value.length >= MAX_DEPTH) {
      warnMaxDepth()
      return null
    }
    const id = `crouton-${Date.now()}-${Math.random()}`
    croutonStates.value.push({
      id,
      action: undefined,
      collection: null,
      activeItem: {},
      items: [],
      loading: 'notLoading',
      isOpen: true,
      containerType: 'block',
      title
    })
    return id
  }

  const clearJustSaved = (): void => {
    croutonStates.value.forEach((s: CroutonState) => { s.justSaved = false })
  }

  const open = async (actionIn: CroutonAction, collection: string, ids: string[] = [], container: 'slideover' | 'modal' | 'dialog' | 'inline' = 'slideover', initialData?: any): Promise<void> => {
    const hasErrors = useCroutonError().foundErrors()
    if (hasErrors) {
      return
    }

    // Check if we've reached maximum depth
    if (croutonStates.value.length >= MAX_DEPTH) {
      warnMaxDepth()
      return
    }

    // Create new state object
    const newState: CroutonState = {
      id: `crouton-${Date.now()}-${Math.random()}`,
      action: actionIn,
      collection: collection,
      activeItem: {},
      items: [],
      loading: `${actionIn}_open` as LoadingState,
      isOpen: true,
      containerType: container
    }

    // A new panel uses up any keep-open flag (#5079)
    clearJustSaved()

    // Add new state to array
    croutonStates.value.push(newState)

    if (actionIn === 'update' || actionIn === 'view') {
      try {
        // Get the apiPath from config
        const collections = useCollections()
        const config = collections.getConfig(collection)
        const apiPath = config?.apiPath || collection
        const fetchStrategy = config?.fetchStrategy || 'query'

        // Determine base API path
        let basePath: string
        if (route.path.includes('/super-admin/')) {
          basePath = `/api/super-admin/${apiPath}`
        } else {
          const teamId = getTeamId()
          if (!teamId) {
            throw new Error('Team context required to open form')
          }
          basePath = `/api/teams/${teamId}/${apiPath}`
        }

        // Build full path based on fetch strategy
        let fullApiPath: string
        let queryParams: Record<string, any> = {}

        if (fetchStrategy === 'restful') {
          // RESTful: /api/teams/{teamId}/{collection}/{itemId}
          fullApiPath = `${basePath}/${ids[0]}`
        } else {
          // Query-based: /api/teams/{teamId}/{collection}?ids=x,y,z
          fullApiPath = basePath
          queryParams = { ids: ids.join(',') }
        }

        // Fetch the item to edit
        const response = await $fetch<any>(fullApiPath, {
          method: 'GET',
          query: queryParams,
          credentials: 'include'
        })

        // Extract the active item from response
        let activeItem: any
        if (response?.items && response?.pagination) {
          activeItem = Array.isArray(response.items) ? response.items[0] : response.items
        } else {
          activeItem = Array.isArray(response) ? response[0] : response
        }

        // Update the state
        const stateIndex = croutonStates.value.findIndex((s: CroutonState) => s.id === newState.id)
        if (stateIndex !== -1) {
          croutonStates.value[stateIndex] = {
            ...croutonStates.value[stateIndex],
            activeItem: activeItem,
            loading: 'notLoading'
          } as CroutonState
        }
        return
      } catch (error) {
        const notify = useNotify()
        const { t } = useT()
        notify.error(t('form.somethingWentWrong'), { description: String(error) })
        // Remove only our own entry — another may have been pushed during the fetch
        removeState(newState.id)
        return
      }
    }

    if (actionIn === 'create') {
      newState.activeItem = initialData || {}
    }

    if (actionIn === 'delete') {
      newState.items = ids
    }

    // Set loading to notLoading
    newState.loading = 'notLoading'
  }

  const close = (stateId?: string): void => {
    if (stateId) {
      // Find the state and set isOpen to false to trigger animation
      const state = croutonStates.value.find((s: CroutonState) => s.id === stateId)
      if (state) {
        state.isOpen = false
      }
    } else {
      // Close the topmost state (backward compatibility)
      const topState = croutonStates.value[croutonStates.value.length - 1]
      // Right after a successful update of the item this side panel edits, the
      // form's close() is skipped once so the user can keep editing (#5079)
      if (topState?.justSaved) {
        topState.justSaved = false
        return
      }
      if (topState) {
        topState.isOpen = false
      }
    }
  }

  // New function to actually remove the state from the array (called after animation)
  const removeState = (stateId: string): void => {
    clearJustSaved()
    const index = croutonStates.value.findIndex((s: CroutonState) => s.id === stateId)
    if (index !== -1) {
      croutonStates.value.splice(index, 1)
    }
  }

  // New function to close all states
  const closeAll = (): void => {
    // Set all states to closed to trigger animations
    croutonStates.value.forEach((state: CroutonState) => {
      state.isOpen = false
    })
    // After a delay, clear all states (fallback in case after:leave doesn't fire)
    setTimeout(() => {
      croutonStates.value = []
    }, 300)
  }

  // Reset function for navigation scenarios
  const reset = (): void => {
    croutonStates.value = []
  }

  return {
    // Modal state
    showCrouton,
    loading,
    action,
    items,
    activeItem,
    activeCollection,
    croutonStates,

    // Modal actions
    open,
    openBlockPanel,
    close,
    closeAll,
    removeState,
    reset,

    // Pagination (still needed for some components)
    pagination,
    setPagination,
    getPagination,
    getDefaultPagination
  }
}
