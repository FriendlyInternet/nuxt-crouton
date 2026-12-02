import { croutonRedirectsConfig } from './composables/useCroutonRedirects'
import { disabledButtonCompoundVariants } from './theme/disabled-button'

// NOTE: the `croutonLayoutBlocks` defaults (collection-list / entity-form / stats)
// moved to @fyit/crouton-layout with the layout engine (#751). They merge back in
// across layers (defu), so apps still see them — core no longer owns them.

export default defineAppConfig({
  croutonCollections: {
    croutonRedirects: croutonRedirectsConfig,
  },
  // Actions this package guards (#4104) — see crouton-auth CLAUDE.md "Permissions (actions)".
  croutonActions: {
    'site:manage': { label: 'permissions.siteManage' },
    'collections:manage': { label: 'permissions.collectionsManage' },
  },
  // Disabled UButton reads as disabled, not just faded (#4329).
  ui: {
    button: {
      compoundVariants: disabledButtonCompoundVariants,
    },
    // Every dashboard top bar is 48px on phones, 64px from sm up (#4677).
    dashboardNavbar: {
      slots: { root: 'max-sm:h-12' },
    },
  },
})
