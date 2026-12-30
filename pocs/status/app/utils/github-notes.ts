// Pure core for components/GithubNotes.vue (#6028): the two reads behind the GitHub notes on top of the map and
// the inbox — the GitHub-limit banner (`/api/status/gh-wait`, #4909) and the "read from GitHub" line
// (`/api/cards/read-at`, #5736). Both are extras, never a page error: a failed read makes no `update` for its
// value (the last one stays) and does not stop the other. No refs, no $fetch, no auto-imports, so it unit-tests.
import type { ReadAtRecord } from '../../shared/read-at'

export interface GhWaitJob { workflow: string, job: string, counter: string | null, until: string, runUrl: string }
export interface GhWaits { until: string | null, jobs: GhWaitJob[] }

export interface GithubNotesPatch {
  waits?: GhWaits
  readAt?: ReadAtRecord | null
}

/** Read both notes at once; each answer that arrives goes through `update` on its own. */
export async function readGithubNotes(args: {
  getWaits: () => Promise<{ data: GhWaits | null } | null | undefined>
  getReadAt: () => Promise<{ data: ReadAtRecord | null } | null | undefined>
  update: (patch: GithubNotesPatch) => void
}): Promise<void> {
  const { getWaits, getReadAt, update } = args
  await Promise.all([
    (async () => {
      try {
        const res = await getWaits()
        if (res?.data) update({ waits: res.data })
      } catch {
        // keep the old value
      }
    })(),
    (async () => {
      try {
        const res = await getReadAt()
        update({ readAt: res?.data ?? null })
      } catch {
        // keep the old value
      }
    })()
  ])
}
