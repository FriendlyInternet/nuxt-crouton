import { defineNitroPlugin } from 'nitropack/runtime'
import { recordActivity } from '../utils/record-activity'

/**
 * Nitro plugin — writes an Activité row for each crouton:activity hook call.
 *
 * Any package can record a server-side save via:
 *   useNitroApp().hooks.callHook('crouton:activity', { event, teamId, operation, collection, itemId, before, after, source })
 *
 * recordActivity never throws, so a logging failure never breaks the caller.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('crouton:activity', async ({ event, ...input }) => {
    await recordActivity(event ?? null, input)
  })
})
