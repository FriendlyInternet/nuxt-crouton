/**
 * The real deps for the core-settings tools (#4609), from crouton-auth. In its
 * own file (like `team-lookup.ts`) so a test can mock it or load it without the
 * pages / collab / layout imports `deps.ts` pulls in.
 *
 * `renameTeam` writes ONLY `organization.name` — `.set()` gets the single key
 * `name`, nothing else. crouton-auth registers no organization-update hook, so
 * this has the same effect on the name as the screen's better-auth update.
 */
import type { CoreSettingsDeps } from './core-settings'
import { pagesTeamDeps } from './team-lookup'

export function coreSettingsDeps(): CoreSettingsDeps {
  const { findTeam } = pagesTeamDeps()
  return {
    findTeam,
    can: async (teamId, userId, action) => {
      const { can } = await import('@fyit/crouton-auth/server/utils/permissions')
      return can(teamId, userId, action)
    },
    renameTeam: async (teamId, name) => {
      const { useDB } = await import('@fyit/crouton-auth/server/utils/database')
      const { organization } = await import('@fyit/crouton-auth/server/database/schema/auth')
      const { eq } = await import('drizzle-orm')
      await useDB().update(organization).set({ name }).where(eq(organization.id, teamId))
      return findTeam(teamId)
    }
  }
}
