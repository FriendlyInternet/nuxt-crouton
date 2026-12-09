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
 *
 * Theme tools (#4983): `readThemeSettings` / `writeThemeSettings` read and write
 * the team's `teamSettings.themeSettings` (inserting the row when missing, like
 * the theme endpoint); `availablePresets` filters crouton-themes'
 * `THEME_PRESET_REGISTRY` by the app config's registered button variants.
 *
 * Site-info tools (#5005): `readSiteSettings` / `writeSiteSettings` do the same
 * on `teamSettings.siteSettings` (the site endpoint's column).
 */
import { getTeamById, getTeamBySlug } from '@fyit/crouton-auth/server/utils/team'
import { THEME_PRESET_REGISTRY } from '@fyit/crouton-themes/presets'
import { shippedThemePresets, type CoreSettingsDeps, type SiteSettings, type SiteSettingsDeps, type ThemeSettings, type ThemeSettingsDeps } from './core-settings'
import { pagesTeamDeps } from './team-lookup'

/** The slice of the app config the preset filter reads. */
type ButtonVariantsAppConfig = { ui?: { button?: { variants?: { variant?: Record<string, unknown> } } } }

async function settingsDb() {
  const { useDB } = await import('@fyit/crouton-auth/server/utils/database')
  const { teamSettings } = await import('@fyit/crouton-auth/server/database/schema/auth')
  const { eq } = await import('drizzle-orm')
  return { db: useDB(), teamSettings, eq }
}

export function coreSettingsDeps(): CoreSettingsDeps & ThemeSettingsDeps & SiteSettingsDeps {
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
      (useRuntimeConfig().public?.crouton?.auth as { teams?: { defaultTeamSlug?: string } } | undefined)?.teams?.defaultTeamSlug,
    readThemeSettings: async (teamId) => {
      const { db, teamSettings, eq } = await settingsDb()
      const [row] = await db.select().from(teamSettings).where(eq(teamSettings.teamId, teamId)).limit(1)
      return (row?.themeSettings as ThemeSettings | null | undefined) ?? null
    },
    writeThemeSettings: async (teamId, settings) => {
      const { db, teamSettings, eq } = await settingsDb()
      const existing = await db.select().from(teamSettings).where(eq(teamSettings.teamId, teamId)).limit(1)
      if (existing.length > 0) {
        await db.update(teamSettings).set({ themeSettings: settings, updatedAt: new Date() }).where(eq(teamSettings.teamId, teamId))
      }
      else {
        await db.insert(teamSettings).values({ teamId, themeSettings: settings })
      }
    },
    readSiteSettings: async (teamId) => {
      const { db, teamSettings, eq } = await settingsDb()
      const [row] = await db.select().from(teamSettings).where(eq(teamSettings.teamId, teamId)).limit(1)
      return (row?.siteSettings as SiteSettings | null | undefined) ?? null
    },
    writeSiteSettings: async (teamId, settings) => {
      const { db, teamSettings, eq } = await settingsDb()
      const existing = await db.select().from(teamSettings).where(eq(teamSettings.teamId, teamId)).limit(1)
      if (existing.length > 0) {
        await db.update(teamSettings).set({ siteSettings: settings, updatedAt: new Date() }).where(eq(teamSettings.teamId, teamId))
      }
      else {
        await db.insert(teamSettings).values({ teamId, siteSettings: settings })
      }
    },
    availablePresets: () =>
      shippedThemePresets(THEME_PRESET_REGISTRY, (useAppConfig() as ButtonVariantsAppConfig).ui?.button?.variants?.variant)
  }
}
