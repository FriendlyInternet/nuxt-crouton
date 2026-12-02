/**
 * Nitro hook types for the printing lifecycle crouton-sales subscribes to (#4728).
 *
 * crouton-printing emits `printing:job:{created,completed,failed}` (through
 * `useNitroApp() as any`) and never imports a domain, so it declares no shape.
 * The consuming domain declares the shape it subscribes to — here, typed from
 * sales' own reaction contracts in `utils/printing-reactions.ts`. Wired by
 * `plugins/printing-subscriber.ts`.
 */
import type { CreatedJob, JobOutcome } from './utils/printing-reactions'

declare module 'nitropack' {
  interface NitroRuntimeHooks {
    'printing:job:created': (payload: { db: any, job: CreatedJob }) => void | Promise<void>
    'printing:job:completed': (payload: { db: any } & JobOutcome) => void | Promise<void>
    'printing:job:failed': (payload: { db: any } & JobOutcome) => void | Promise<void>
  }
}

export {}
