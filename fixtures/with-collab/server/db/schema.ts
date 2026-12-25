// Database schema exports
// This file is auto-managed by crouton-generate

// Export auth schema from crouton-auth package (includes teamSettings)
export * from '@fyit/crouton-auth/server/database/schema/auth'
export * from './translations-ui'
export { mainItems } from '../../layers/main/collections/items/server/database/schema'

// Activity log tables (crouton-events, #5760) — copied from apps/velo/server/db/schema.ts.
// Named, not `export *`: NuxtHub bundles `export *` of an external module into a helper chunk
// it doesn't copy, so local dev 500s on the missing chunk.
import * as events from '@fyit/crouton-events/server/database/schema'

export const croutonOperations = events.croutonOperations
export const croutonEvents = events.croutonEvents
