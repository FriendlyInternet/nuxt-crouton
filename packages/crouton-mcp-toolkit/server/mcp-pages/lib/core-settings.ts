/**
 * Core-settings tools (#4605, #4609), as plain functions with injected deps so
 * the rules are testable without Nitro.
 *
 * Rule: a core-settings tool can only do what the signed-in user may do in the
 * admin screens — nothing that deletes data or publishes.
 *
 * `update_team` renames a team under the SAME rule as Admin → Team → Settings
 * (crouton-auth `Team/Settings.vue`): the permission is `team:manage` (the
 * screen's `useCan('team:manage')`, NOT the page rule `canEditPages`), and the
 * name check is the screen's `validate()` (`TEAM_NAME_RULES`), in the same order, measured on the
 * name as given and saved as given.
 */
import type { PagesAccess } from './auth'
import { fail, NO_ACCESS_ERROR, ok, type PagesToolResult, type PagesToolTeam } from './tools'

export interface CoreSettingsDeps {
  /** A team by id, else by slug; null when neither matches. */
  findTeam: (idOrSlug: string) => Promise<PagesToolTeam | null>
  /** crouton-auth `can(teamId, userId, action)`. */
  can: (teamId: string, userId: string, action: string) => Promise<boolean>
  /** Writes ONLY organization.name for that id; returns the team after the write (null if gone). */
  renameTeam: (teamId: string, name: string) => Promise<PagesToolTeam | null>
}

/** Same text for "unknown team" and "not allowed", so a non-member can't tell a team exists. */
export const TEAM_SETTINGS_NO_ACCESS_ERROR = 'pas accès aux réglages de cette équipe'

/** The permission Admin → Team → Settings checks. */
const TEAM_MANAGE_ACTION = 'team:manage'

/**
 * The Team settings screen's name checks (Settings.vue `validate()`), in its
 * order: the first rule that matches gives the reason. Length is measured on the
 * name as given (not trimmed), like the screen.
 */
const TEAM_NAME_RULES: Array<{ refuses: (name: string) => boolean, reason: string }> = [
  { refuses: name => !name.trim(), reason: 'name is required' },
  { refuses: name => name.length < 2, reason: 'name must be at least 2 characters' },
  { refuses: name => name.length > 50, reason: 'name must be at most 50 characters' }
]

/** The reason the name is refused, or null when it is valid. */
function validateTeamName(name: unknown): string | null {
  if (typeof name !== 'string') return TEAM_NAME_RULES[0]!.reason
  return TEAM_NAME_RULES.find(rule => rule.refuses(name))?.reason ?? null
}

/** The team the `team` argument names, or null (a missing / non-string argument names none). */
function findNamedTeam(team: unknown, deps: CoreSettingsDeps): Promise<PagesToolTeam | null> {
  return typeof team === 'string' && team ? deps.findTeam(team) : Promise.resolve(null)
}

/** The team the signed-in user may manage, or null (unknown and not-allowed look the same). */
async function manageableTeam(ctx: PagesAccess, team: unknown, deps: CoreSettingsDeps): Promise<PagesToolTeam | null> {
  const found = await findNamedTeam(team, deps)
  if (!found) return null
  return (await deps.can(found.id, ctx.userId, TEAM_MANAGE_ACTION)) ? found : null
}

export async function updateTeamTool(
  ctx: PagesAccess | undefined,
  args: { team: string, name: string },
  deps: CoreSettingsDeps
): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  // Permission before validation: a member never learns the rule details for a team they can't manage
  const found = await manageableTeam(ctx, args.team, deps)
  return found ? renameManageableTeam(found, args.name, deps) : fail(TEAM_SETTINGS_NO_ACCESS_ERROR)
}

/** Validate the name like the screen, then write it (as given) for that team only. */
async function renameManageableTeam(team: PagesToolTeam, name: string, deps: CoreSettingsDeps): Promise<PagesToolResult> {
  const reason = validateTeamName(name)
  if (reason) return fail(reason)
  const renamed = await deps.renameTeam(team.id, name)
  return renamed ? renamedResult(renamed) : fail('team not found')
}

function renamedResult(renamed: PagesToolTeam): PagesToolResult {
  return ok({ id: renamed.id, slug: renamed.slug, name: renamed.name, note: 'Renamed. It shows in Admin → Team → Settings.' })
}
