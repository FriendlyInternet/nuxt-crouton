/**
 * Activité recording for redirect saves (#4831): the guarded before-read and the
 * guarded `crouton:activity` hook call. Neither ever throws — recording must never
 * fail a save.
 */
import type { H3Event } from 'h3'
import { useNitroApp } from 'nitropack/runtime'
import { getCroutonRedirectsByIds } from '../database/queries/redirects'

type Row = Record<string, unknown>

/** The redirect row as it is now, or null when missing or the read fails. */
export async function readRedirectBefore(teamId: string, redirectId: string): Promise<Row | null> {
  try {
    const [row] = await getCroutonRedirectsByIds(teamId, [redirectId])
    return (row ?? null) as Row | null
  } catch {
    return null
  }
}

export interface RedirectActivityInput {
  event: H3Event
  teamId: string
  operation: 'create' | 'update' | 'delete'
  itemId: string
  before?: Row | null
  after?: Row | null
}

/** Ask for one Activité entry for a redirect save; a hook failure is only logged. */
export async function recordRedirectActivity(input: RedirectActivityInput): Promise<void> {
  try {
    await useNitroApp().hooks.callHook('crouton:activity', {
      ...input,
      collection: 'croutonRedirects',
      source: 'crouton-core'
    })
  } catch (err) {
    console.error('[crouton-core] Activity hook failed:', err)
  }
}
