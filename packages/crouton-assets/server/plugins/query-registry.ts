// #2309 — make this package's collections queryable by the public collection endpoints
// (crouton-pages' collection-binder pages) without the app generating a registry entry.
// nuxt/server has nothing for server plugins, so this one comes from Nitro itself (#6123).
import { defineNitroPlugin } from 'nitropack/runtime'
import { registerCollectionQueries } from '@fyit/crouton-core/shared/utils/query-registry'
import { assetsQueryRegistry } from '../query-registry'

export default defineNitroPlugin(() => {
  registerCollectionQueries(assetsQueryRegistry)
})
