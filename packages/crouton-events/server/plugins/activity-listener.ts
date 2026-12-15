import { defineNitroPlugin } from 'nitropack/runtime'
import { recordActivity } from '../utils/record-activity'

/**
 * Nitro plugin — writes an Activité row for each crouton:activity hook call.
 *
 * Any package can record a server-side save via:
 *   useNitroApp().hooks.callHook('crouton:activity', { event, teamId, operation, collection, itemId, before, after, source })
 *
 * recordActivity never throws, so a logging failure never breaks the caller.
 * When a request is given, the write finishes after the reply (`event.waitUntil`),
 * so a save never waits for Activité (#4766). Without a request it is awaited.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('crouton:activity', async ({ event, ...input }) => {
    // recordActivity never throws; the .catch also covers a mocked or future rejection
    const write = Promise.resolve()
      .then(() => recordActivity(event ?? null, input))
      .catch((err) => { console.error('[CroutonEvents] activity listener failed', err) })
    if (event?.waitUntil) {
      event.waitUntil(write) // finish after the reply (#4766)
      return
    }
    await write // no request (e.g. a script): nothing to hand the work to
  })
})
