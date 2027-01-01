// GET /api/status/changelog — PRs merged to main in the last 30 days (owner-only).
// Reads only the stored copy (KV `status-changelog:<team>`, #6124) — never GitHub. The copy is written at
// the end of every card sync by `writeChangelog` (server/utils/changelog-write.ts); `readAt` is when it was made.
// Before the first write → `data: null, readAt: null` plus a text; a failed KV read → `data: null` plus the
// error (never 500). → { data: ChangelogRow[] | null, error, readAt }
import { resolveTeamAndCheckMembership } from '@fyit/crouton-auth/server/utils/team'
import { changelogKey, type ChangelogSnapshot } from '../../utils/changelog-core'

export default defineEventHandler(async (event) => {
  await requireStatusOwner(event)
  const { team } = await resolveTeamAndCheckMembership(event)
  try {
    const snapshot = await useStorage('kv').getItem<ChangelogSnapshot>(changelogKey(team.id))
    if (!snapshot) return { data: null, error: 'Not read yet. The list fills in at the next read of GitHub.', readAt: null }
    return { data: snapshot.rows, error: snapshot.readAt.ok ? null : snapshot.readAt.problems, readAt: snapshot.readAt }
  } catch (e) {
    console.error('[status/changelog]', e)
    const msg = `Could not read the stored list: ${e instanceof Error ? e.message : String(e)}`
    return { data: null, error: msg, readAt: { at: new Date().toISOString(), ok: false, problems: msg, lastOkAt: null } }
  }
})
