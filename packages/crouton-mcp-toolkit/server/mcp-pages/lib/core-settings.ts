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
 *
 * `read_theme` / `update_theme` (#4983) mirror Admin → Team → Look and feel
 * under its permission `site:manage`. The value lists are copied from
 * crouton-core's `PATCH /api/teams/[id]/settings/theme` (not imported: crouton-
 * core is not approved for change); a preset must be one this app ships
 * (`shippedThemePresets`, the screen's `useAvailableThemePresets` test);
 * colours and corner radius only apply to the custom theme; a change merges
 * into the stored themeSettings instead of replacing it. The screen's Save does
 * not keep `allowUserThemes`, so the tools say its next Save resets it.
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
function findNamedTeam(team: unknown, deps: Pick<CoreSettingsDeps, 'findTeam'>): Promise<PagesToolTeam | null> {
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

// ─── read_theme / update_theme (#4983) ────────────────────────────────────────

/** theme.patch.ts's primary colours (copied, crouton-core is not approved for change). */
const THEME_PRIMARY_COLORS = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green',
  'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo',
  'violet', 'purple', 'fuchsia', 'pink', 'rose'
] as const
/** theme.patch.ts's neutral colours. */
const THEME_NEUTRAL_COLORS = ['slate', 'gray', 'zinc', 'neutral', 'stone'] as const
/** theme.patch.ts's corner radii (rem). */
const THEME_RADII = [0, 0.125, 0.25, 0.375, 0.5] as const

/** The permission Admin → Team → Look and feel (and its endpoint) checks. */
const SITE_MANAGE_ACTION = 'site:manage'

export const PRIMARY_INVALID = `primary must be one of: ${THEME_PRIMARY_COLORS.join(', ')}`
const NEUTRAL_INVALID = `neutral must be one of: ${THEME_NEUTRAL_COLORS.join(', ')}`
export const RADIUS_INVALID = `radius must be one of: ${THEME_RADII.join(', ')}`
export const ALLOW_USER_THEMES_INVALID = 'allowUserThemes must be true or false'

/** The reason a preset outside this app's themes is refused. */
export const presetInvalid = (allowed: string[]): string => `preset must be one of: ${allowed.join(', ')}`

/** The reason colours / radius are refused while a named theme is active. */
const colorsNeedCustom = (active: string): string =>
  `the active theme is "${active}"; colours and corner radius only apply to the custom theme — pass preset: 'custom' to use your own colours`

export const ALLOW_USER_THEMES_NOTE = 'Saving the Look and feel screen later turns "let members pick their own theme" back on (that screen does not keep this setting).'

/** A team's stored theme settings (teamSettings.themeSettings). */
export interface ThemeSettings {
  preset?: string
  primary?: string
  neutral?: string
  radius?: number
  allowUserThemes?: boolean
}

/** Separate from CoreSettingsDeps so update_team's deps stay as they were. */
export type ThemeSettingsDeps = Pick<CoreSettingsDeps, 'findTeam' | 'can'> & {
  /** The stored themeSettings for that team, or null when there is none. */
  readThemeSettings: (teamId: string) => Promise<ThemeSettings | null>
  /** Writes the whole themeSettings for that team (inserting the teamSettings row if missing). */
  writeThemeSettings: (teamId: string, settings: ThemeSettings) => Promise<void>
  /** 'custom' plus the theme presets this app ships. */
  availablePresets: () => string[]
}

/**
 * 'custom' plus every registry theme whose `checkVariant` is a registered button
 * variant — the screen's `useAvailableThemePresets` test. The theme NAME is
 * never tested (blackandwhite's variant is bw-solid).
 */
export function shippedThemePresets(
  registry: Record<string, { checkVariant: string }>,
  registeredVariants: Record<string, unknown> | undefined
): string[] {
  const registered = registeredVariants ?? {}
  const shipped = Object.entries(registry)
    .filter(([, entry]) => !!entry.checkVariant && entry.checkVariant in registered)
    .map(([name]) => name)
  return ['custom', ...shipped.filter(name => name !== 'custom')]
}

/** The team the signed-in user may manage the look of, or null (unknown and not-allowed look the same). */
async function siteManageableTeam(ctx: PagesAccess, team: unknown, deps: ThemeSettingsDeps): Promise<PagesToolTeam | null> {
  const found = await findNamedTeam(team, deps)
  return found && (await deps.can(found.id, ctx.userId, SITE_MANAGE_ACTION)) ? found : null
}

const activePreset = (settings: ThemeSettings | null | undefined): string => settings?.preset ?? 'custom'

export async function readThemeTool(
  ctx: PagesAccess | undefined,
  args: { team: string },
  deps: ThemeSettingsDeps
): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  const found = await siteManageableTeam(ctx, args.team, deps)
  if (!found) return fail(TEAM_SETTINGS_NO_ACCESS_ERROR)
  const stored = await deps.readThemeSettings(found.id)
  return ok({
    settings: stored ?? {},
    allowed: {
      preset: deps.availablePresets(),
      primary: [...THEME_PRIMARY_COLORS],
      neutral: [...THEME_NEUTRAL_COLORS],
      radius: [...THEME_RADII],
      allowUserThemes: `true | false — ${ALLOW_USER_THEMES_NOTE}`
    },
    colorsApply: activePreset(stored) === 'custom'
  })
}

/** The theme keys, in the check order. */
const THEME_KEYS = ['preset', 'primary', 'neutral', 'radius', 'allowUserThemes'] as const

/** The keys that were given (anything but undefined). */
function givenThemeChanges(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(THEME_KEYS.filter(key => args[key] !== undefined).map(key => [key, args[key]]))
}

/** The reason when the value is not in the list, else null. */
const oneOf = (list: readonly unknown[], value: unknown, reason: string): string | null =>
  list.includes(value) ? null : reason

/**
 * Each key's check, in check order: the reason the value is refused, or null.
 * Runtime checks, so a non-string preset or allowUserThemes 'yes' fails.
 * `presets` is a thunk so the app config is only read when a preset is given.
 */
const THEME_VALUE_RULES: Record<typeof THEME_KEYS[number], (value: unknown, presets: () => string[]) => string | null> = {
  preset: (value, presets) => oneOf(presets(), value, presetInvalid(presets())),
  primary: value => oneOf(THEME_PRIMARY_COLORS, value, PRIMARY_INVALID),
  neutral: value => oneOf(THEME_NEUTRAL_COLORS, value, NEUTRAL_INVALID),
  radius: value => oneOf(THEME_RADII, value, RADIUS_INVALID),
  allowUserThemes: value => oneOf([true, false], value, ALLOW_USER_THEMES_INVALID)
}

/** The first refused value's reason (in key order), or null. */
function validateThemeChanges(given: Record<string, unknown>, deps: ThemeSettingsDeps): string | null {
  const presets = () => deps.availablePresets()
  const reasons = THEME_KEYS.filter(key => key in given).map(key => THEME_VALUE_RULES[key](given[key], presets))
  return reasons.find(reason => reason !== null) ?? null
}

const COLOR_KEYS = ['primary', 'neutral', 'radius'] as const

/** Colours / radius given while the effective theme (given, else stored, else custom) is a named one. */
function colorsRefusal(given: Record<string, unknown>, stored: ThemeSettings): string | null {
  const effective = (given.preset as string | undefined) ?? activePreset(stored)
  const setsColors = COLOR_KEYS.some(key => key in given)
  return effective !== 'custom' && setsColors ? colorsNeedCustom(effective) : null
}

/** Why the changes are refused (nothing given, a bad value, colours on a named theme), or null. */
function themeChangesRefusal(given: Record<string, unknown>, stored: ThemeSettings, deps: ThemeSettingsDeps): string | null {
  if (Object.keys(given).length === 0) return NOTHING_TO_CHANGE_ERROR
  return validateThemeChanges(given, deps) ?? colorsRefusal(given, stored)
}

export async function updateThemeTool(
  ctx: PagesAccess | undefined,
  args: { team: string } & Record<string, unknown>,
  deps: ThemeSettingsDeps
): Promise<PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  // Permission before validation: a member never learns the rules for a team they can't manage
  const found = await siteManageableTeam(ctx, args.team, deps)
  return found ? updateManageableTheme(found, args, deps) : fail(TEAM_SETTINGS_NO_ACCESS_ERROR)
}

async function updateManageableTheme(team: PagesToolTeam, args: Record<string, unknown>, deps: ThemeSettingsDeps): Promise<PagesToolResult> {
  const given = givenThemeChanges(args)
  const stored = (await deps.readThemeSettings(team.id)) ?? {}
  const refusal = themeChangesRefusal(given, stored, deps)
  return refusal ? fail(refusal) : writeTheme(team, { ...stored, ...given }, 'allowUserThemes' in given, deps)
}

/** Write the merged settings; the note warns about the Look and feel screen when allowUserThemes changed. */
async function writeTheme(team: PagesToolTeam, merged: ThemeSettings, allowUserThemesChanged: boolean, deps: ThemeSettingsDeps): Promise<PagesToolResult> {
  await deps.writeThemeSettings(team.id, merged)
  const note = ['Saved. It shows in Admin → Team → Look and feel.', ...(allowUserThemesChanged ? [ALLOW_USER_THEMES_NOTE] : [])].join(' ')
  return ok({ settings: merged, note })
}
