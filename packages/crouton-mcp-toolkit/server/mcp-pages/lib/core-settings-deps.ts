/**
 * The real deps for the core-settings tools (#4609, #4932), from crouton-auth.
 * In its own file (like `team-lookup.ts`) so a test can mock it or load it
 * without the pages / collab / layout imports `deps.ts` pulls in.
 *
 * `updateTeam` writes ONLY the given keys of `organization` (name / slug /
 * logo) — `.set()` gets exactly those, nothing else — then re-reads the team
 * with crouton-auth's `getTeamById` (which includes the logo). crouton-auth
 * registers no organization-update hook, so this has the same effect as the
 * screen's better-auth update. `slugTaken` asks `getTeamBySlug`;
 * `defaultTeamSlug` reads crouton-auth's runtime config.
 */
import { getTeamById, getTeamBySlug } from '@fyit/crouton-auth/server/utils/team'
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
    updateTeam: async (teamId, changes) => {
      const { useDB } = await import('@fyit/crouton-auth/server/utils/database')
      const { organization } = await import('@fyit/crouton-auth/server/database/schema/auth')
      const { eq } = await import('drizzle-orm')
      const values = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined))
      await useDB().update(organization).set(values).where(eq(organization.id, teamId))
      const t = await getTeamById(useEvent(), teamId)
      return t ? { id: t.id, slug: t.slug, name: t.name, logo: t.logo ?? null } : null
    },
    slugTaken: async (slug, exceptTeamId) => {
      const t = await getTeamBySlug(useEvent(), slug)
      return !!t && t.id !== exceptTeamId
    },
    defaultTeamSlug: () =>
      (useRuntimeConfig().public?.crouton?.auth as { teams?: { defaultTeamSlug?: string } } | undefined)?.teams?.defaultTeamSlug
  }
}
