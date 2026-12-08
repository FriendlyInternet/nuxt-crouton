/**
 * Core-settings tools (#4605, #4609, #4932), as plain functions with injected
 * deps so the rules are testable without Nitro.
 *
 * Rule: a core-settings tool can only do what the signed-in user may do in the
 * admin screens — nothing that deletes data or publishes.
 *
 * `update_team` changes a team's name, web address (slug) and/or logo under the
 * SAME rule as Admin → Team → Settings (crouton-auth `Team/Settings.vue`): the
 * permission is `team:manage` (the screen's `useCan('team:manage')`, NOT the
 * page rule `canEditPages`), and the checks are the screen's `validate()`
 * (`TEAM_NAME_RULES`, `TEAM_SLUG_RULES`, `TEAM_LOGO_RULES`), in the same order.
 * An empty logo means "unchanged" (the screen sends `logo || undefined`, so it
 * never clears one). Extra guards the screen gets from the database or the
 * sign-in flow: a slug used by another team is refused (also when the unique
 * constraint catches a race), and the app's `defaultTeamSlug` team keeps its
 * slug — else the next sign-in would create a new, empty default team.
 */
import type { PagesAccess } from './auth'
import { fail, NO_ACCESS_ERROR, ok, type PagesToolResult, type PagesToolTeam } from './tools'

/** A team as the core-settings tools see it: the page-tool team plus its logo. */
export type CoreSettingsTeam = PagesToolTeam & { logo: string | null }

/** The keys `update_team` may write; only the given ones are set. */
export interface TeamChanges {
  name?: string
  slug?: string
  logo?: string
}

export interface CoreSettingsDeps {
  /** A team by id, else by slug; null when neither matches. */
  findTeam: (idOrSlug: string) => Promise<PagesToolTeam | null>
  /** crouton-auth `can(teamId, userId, action)`. */
  can: (teamId: string, userId: string, action: string) => Promise<boolean>
  /** Writes ONLY the given keys of organization for that id; returns the team after the write (null if gone). */
  updateTeam: (teamId: string, changes: TeamChanges) => Promise<CoreSettingsTeam | null>
  /** True when another team (not `exceptTeamId`) already uses that slug. */
  slugTaken: (slug: string, exceptTeamId: string) => Promise<boolean>
  /** The app's default team slug (crouton-auth `teams.defaultTeamSlug`), if any. */
  defaultTeamSlug: () => string | undefined
}

/** Same text for "unknown team" and "not allowed", so a non-member can't tell a team exists. */
export const TEAM_SETTINGS_NO_ACCESS_ERROR = 'pas accès aux réglages de cette équipe'

export const NOTHING_TO_CHANGE_ERROR = 'nothing to change'
export const SLUG_REQUIRED = 'slug is required'
export const SLUG_INVALID = 'slug may only use a–z, 0–9 and hyphens, and can\'t start or end with a hyphen'
export const LOGO_INVALID = 'logo must be an /images/… path or an http(s) URL'
export const SLUG_TAKEN_ERROR = 'that web address is already used by another team'
export const DEFAULT_TEAM_SLUG_ERROR = 'this is the app\'s default team; its web address can only be changed in Admin → Team → Settings'

/** The permission Admin → Team → Settings checks. */
const TEAM_MANAGE_ACTION = 'team:manage'

type Rule = { refuses: (value: string) => boolean, reason: string }

/**
 * The Team settings screen's name checks (Settings.vue `validate()`), in its
 * order: the first rule that matches gives the reason. Length is measured on the
 * name as given (not trimmed), like the screen.
 */
const TEAM_NAME_RULES: Rule[] = [
  { refuses: name => !name.trim(), reason: 'name is required' },
  { refuses: name => name.length < 2, reason: 'name must be at least 2 characters' },
  { refuses: name => name.length > 50, reason: 'name must be at most 50 characters' }
]

/** The screen's slug checks (Settings.vue `validate()`), in its order. */
const TEAM_SLUG_RULES: Rule[] = [
  { refuses: slug => !slug.trim(), reason: SLUG_REQUIRED },
  { refuses: slug => !/^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(slug), reason: SLUG_INVALID }
]

/** The screen's logo check (only applied to a non-empty logo, like the screen). */
const TEAM_LOGO_RULES: Rule[] = [
  { refuses: logo => !/^(https?:\/\/|\/images\/)/.test(logo), reason: LOGO_INVALID }
]

/** The reason the value is refused, or null when it is valid. A non-string fails the first rule. */
function firstRefusal(value: unknown, rules: Rule[]): string | null {
  if (typeof value !== 'string') return rules[0]!.reason
  return rules.find(rule => rule.refuses(value))?.reason ?? null
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : '')
const errorCause = (e: unknown): unknown => (e instanceof Error ? e.cause : undefined)

/**
 * True when the error, or an error in its `cause` chain (max 5 levels, so a
 * cyclic chain ends), is a UNIQUE constraint failure. drizzle wraps every query
 * error as `DrizzleQueryError` ("Failed query: …"); the database text is only
 * on `cause.message`, so checking `e.message` alone would never match.
 */
function isUniqueViolation(e: unknown, depth = 0): boolean {
  if (depth >= 5 || e === undefined) return false
  return /UNIQUE constraint failed/i.test(errorMessage(e)) || isUniqueViolation(errorCause(e), depth + 1)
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
  args: { team: string, name?: string, slug?: string, logo?: string },
  deps: CoreSettingsDeps
): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  // Permission before validation: a member never learns the rule details for a team they can't manage
  const found = await manageableTeam(ctx, args.team, deps)
  return found ? updateManageableTeam(found, args, deps) : fail(TEAM_SETTINGS_NO_ACCESS_ERROR)
}

/** The writable keys, in the screen's check order. */
const CHANGE_KEYS = ['name', 'slug', 'logo'] as const

const RULES_BY_KEY: Record<keyof TeamChanges, Rule[]> = {
  name: TEAM_NAME_RULES,
  slug: TEAM_SLUG_RULES,
  logo: TEAM_LOGO_RULES
}

/** A key counts as given when present; an empty logo means "unchanged" and is not. */
const isGiven = (key: keyof TeamChanges, value: string | undefined): value is string =>
  value !== undefined && !(key === 'logo' && value === '')

/** The keys that were given. */
function givenChanges(args: TeamChanges): TeamChanges {
  const changes: TeamChanges = {}
  for (const key of CHANGE_KEYS) {
    const value = args[key]
    if (isGiven(key, value)) changes[key] = value
  }
  return changes
}

/** The screen's checks in its order (name, slug, logo); the first reason, or null. */
function validateChanges(changes: TeamChanges): string | null {
  for (const key of CHANGE_KEYS) {
    const reason = changes[key] === undefined ? null : firstRefusal(changes[key], RULES_BY_KEY[key])
    if (reason) return reason
  }
  return null
}

const slugChanged = (team: PagesToolTeam, changes: TeamChanges): boolean =>
  changes.slug !== undefined && changes.slug !== team.slug

/** Why a slug change is refused (default team, used elsewhere), or null. */
async function slugChangeRefusal(team: PagesToolTeam, slug: string, deps: CoreSettingsDeps): Promise<string | null> {
  if (team.slug === deps.defaultTeamSlug()) return DEFAULT_TEAM_SLUG_ERROR
  if (await deps.slugTaken(slug, team.id)) return SLUG_TAKEN_ERROR
  return null
}

/** Validate like the screen, then write the given keys for that team only. */
async function updateManageableTeam(team: PagesToolTeam, args: TeamChanges, deps: CoreSettingsDeps): Promise<PagesToolResult> {
  const changes = givenChanges(args)
  const refusal = await changesRefusal(team, changes, deps)
  return refusal ? fail(refusal) : writeChanges(team, changes, deps)
}

/** Why the changes are refused (nothing given, a screen check, a slug guard), or null. */
async function changesRefusal(team: PagesToolTeam, changes: TeamChanges, deps: CoreSettingsDeps): Promise<string | null> {
  if (Object.keys(changes).length === 0) return NOTHING_TO_CHANGE_ERROR
  return validateChanges(changes) ?? (slugChanged(team, changes) ? slugChangeRefusal(team, changes.slug!, deps) : null)
}

/** Write the changes; a slug clash caught by the unique constraint (a race) is refused as taken. */
async function writeChanges(team: PagesToolTeam, changes: TeamChanges, deps: CoreSettingsDeps): Promise<PagesToolResult> {
  try {
    const updated = await deps.updateTeam(team.id, changes)
    return updated ? updatedResult(team, updated, slugChanged(team, changes)) : fail('team not found')
  }
  catch (e) {
    return slugClashResult(changes, e)
  }
}

/** A write that failed on the slug's unique constraint is refused as taken; any other error is re-thrown. */
function slugClashResult(changes: TeamChanges, e: unknown): PagesToolResult {
  if (changes.slug !== undefined && isUniqueViolation(e)) return fail(SLUG_TAKEN_ERROR)
  throw e
}

function updatedResult(before: PagesToolTeam, updated: CoreSettingsTeam, slugChanged: boolean): PagesToolResult {
  const note = slugChanged
    ? `The web address changed from /${before.slug} to /${updated.slug}. Old links to this site no longer work; open the site again at the new address.`
    : 'Saved. It shows in Admin → Team → Settings.'
  return ok({ id: updated.id, slug: updated.slug, name: updated.name, logo: updated.logo, note })
}
