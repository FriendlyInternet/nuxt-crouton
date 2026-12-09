/**
 * `list_translations` / `set_translation` (#5042): Claude reads and changes a
 * site's interface texts (team overrides of crouton-i18n's `translations_ui`),
 * under the Translations screen's rule (`translations:manage`), as plain
 * functions with injected deps so the rules are testable without Nitro.
 *
 * - **Gate first.** An unknown team, or a user without `translations:manage`,
 *   gets the same refusal (`TEAM_SETTINGS_NO_ACCESS_ERROR`) before any argument
 *   is checked or any row is read.
 * - **This team only, by key.** The override is looked up by
 *   (team, namespace, keyPath); another team's row is never read or written.
 * - **Only the site's languages.** Every language code in `values` must be one
 *   of the app's `croutonI18n.supportedLocales`.
 * - **Locked texts are refused.** A default row with `isOverrideable: false`
 *   can't be changed per site (the endpoint's 403); nothing is written.
 * - **Merge, don't replace.** The endpoint's PATCH replaces `values`, so the
 *   tool merges the given languages into the stored ones itself.
 * - **No delete.** No tool or dep removes an override: set the text back to its
 *   default instead.
 */
import type { PagesAccess } from './auth'
import { isUniqueViolation, NOTHING_TO_CHANGE_ERROR, TEAM_SETTINGS_NO_ACCESS_ERROR, type CoreSettingsDeps } from './core-settings'
import { fail, NO_ACCESS_ERROR, ok, type PagesToolResult, type PagesToolTeam } from './tools'

/** The permission Admin → Translations checks. */
const TRANSLATIONS_MANAGE_ACTION = 'translations:manage'

export const TRANSLATION_LOCKED_ERROR = 'this text can\'t be changed per site'
export const localesInvalid = (allowed: string[]): string => `unknown language; this site's languages are: ${allowed.join(', ')}`
export const KEY_PATH_REQUIRED = 'keyPath is required'
export const VALUES_INVALID = 'values must be { <language code>: text }'
export const TRANSLATION_NO_DELETE_NOTE = 'a change can\'t be removed by Claude; set the text back to its default instead'

/** Max rows `list_translations` returns (plus a count of the rest). */
const LIST_LIMIT = 100
const DEFAULT_NAMESPACE = 'ui'

/** One row of crouton-i18n `getSystemTranslationsWithTeamOverrides`. */
export interface TranslationListRow {
  keyPath: string
  namespace: string
  category: string
  systemValues: Record<string, string> | null
  teamValues?: Record<string, string> | null
  hasOverride?: boolean
  [key: string]: unknown
}

/** A team override row of `translations_ui`. */
export interface TeamOverrideRow {
  id: string
  teamId: string | null
  namespace: string
  keyPath: string
  category: string
  values: Record<string, string>
  [key: string]: unknown
}

/** A new team override, as `createOverride` inserts it. */
export interface NewTeamOverride {
  userId: string
  teamId: string
  namespace: string
  keyPath: string
  category: string
  values: Record<string, string>
  isOverrideable: true
}

export interface TranslationOperation {
  type: 'i18n:translation-ui:created' | 'i18n:translation-ui:updated'
  teamId: string
  userId: string
  metadata: { translationId: string, keyPath: string }
}

/** No delete member on purpose: no tool or dep removes an override. */
export type TranslationDeps = Pick<CoreSettingsDeps, 'findTeam' | 'can'> & {
  /** The app's languages (`croutonI18n.supportedLocales`). */
  supportedLocales: () => string[]
  /** Defaults merged with that team's overrides (optionally one language). */
  listTranslations: (teamId: string, locale?: string) => Promise<TranslationListRow[]>
  /** The default (teamId IS NULL) row for that key, or null. */
  findSystemTranslation: (keyPath: string, namespace: string) => Promise<{ category: string, isOverrideable: boolean } | null>
  /** That team's override for that key, or null. */
  findTeamOverride: (teamId: string, keyPath: string, namespace: string) => Promise<TeamOverrideRow | null>
  /** Inserts the override; returns it. */
  createOverride: (row: NewTeamOverride) => Promise<TeamOverrideRow>
  /** Replaces the values of that team's override; the row after, or null. */
  updateOverrideValues: (teamId: string, id: string, values: Record<string, string>) => Promise<TeamOverrideRow | null>
  /** Fires `crouton:operation` (best-effort). */
  emitOperation: (input: TranslationOperation) => Promise<void>
}

const isResult = (value: PagesToolTeam | PagesToolResult): value is PagesToolResult => 'content' in value

/** The team whose texts the user may manage, else the no-access refusal (checked before anything else). */
async function translationTeam(ctx: PagesAccess | undefined, team: unknown, deps: TranslationDeps): Promise<PagesToolTeam | PagesToolResult> {
  if (!ctx) return fail(NO_ACCESS_ERROR)
  return (await manageableTeam(ctx, team, deps)) ?? fail(TEAM_SETTINGS_NO_ACCESS_ERROR)
}

/** The team the `team` argument names, or null (a missing / non-string argument names none). */
function findNamedTeam(team: unknown, deps: TranslationDeps): Promise<PagesToolTeam | null> {
  return typeof team === 'string' && team ? deps.findTeam(team) : Promise.resolve(null)
}

/** The named team when the user may manage its texts, else null (unknown and not-allowed look the same). */
async function manageableTeam(ctx: PagesAccess, team: unknown, deps: TranslationDeps): Promise<PagesToolTeam | null> {
  const found = await findNamedTeam(team, deps)
  return found && (await deps.can(found.id, ctx.userId, TRANSLATIONS_MANAGE_ACTION)) ? found : null
}

const stringsOf = (values: Record<string, string> | null | undefined): string[] =>
  Object.values(values ?? {}).filter((v): v is string => typeof v === 'string')

/** True when the search text is in the key or any of its texts (case-insensitive). */
function matchesSearch(row: TranslationListRow, search: string): boolean {
  const needle = search.toLowerCase()
  return [row.keyPath, ...stringsOf(row.systemValues), ...stringsOf(row.teamValues)]
    .some(text => text.toLowerCase().includes(needle))
}

function filterRows(rows: TranslationListRow[], args: { search?: string, category?: string }): TranslationListRow[] {
  const byCategory = args.category ? rows.filter(r => r.category === args.category) : rows
  return args.search ? byCategory.filter(r => matchesSearch(r, args.search!)) : byCategory
}

export async function listTranslationsTool(
  ctx: PagesAccess | undefined,
  args: { team: string, search?: string, category?: string, locale?: string },
  deps: TranslationDeps
): Promise<PagesToolResult> {
  const team = await translationTeam(ctx, args.team, deps)
  if (isResult(team)) return team
  const rows = filterRows(await deps.listTranslations(team.id, args.locale), args)
  const total = rows.length
  return ok({
    translations: rows.slice(0, LIST_LIMIT).map(r => ({
      keyPath: r.keyPath,
      namespace: r.namespace,
      category: r.category,
      systemValues: r.systemValues ?? {},
      teamValues: r.teamValues ?? {},
      changed: !!r.hasOverride
    })),
    total,
    more: Math.max(0, total - LIST_LIMIT),
    note: `Shown in Admin → Translations. Defaults that only live in the app's language files are not listed; set_translation still changes them by key (e.g. table.search). ${TRANSLATION_NO_DELETE_NOTE}.`
  })
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Why the arguments are refused, or null (keyPath, then values' shape, then non-empty, then languages). */
const isKeyPath = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const isTextRecord = (value: unknown): value is Record<string, string> =>
  isPlainObject(value) && Object.values(value).every(v => typeof v === 'string')

/** Why the languages are refused (none given, or one the site doesn't have), or null. */
function localesRefusal(values: Record<string, string>, deps: TranslationDeps): string | null {
  const locales = Object.keys(values)
  if (locales.length === 0) return NOTHING_TO_CHANGE_ERROR
  const allowed = deps.supportedLocales()
  return locales.every(l => allowed.includes(l)) ? null : localesInvalid(allowed)
}

/** Why the arguments are refused, or null (keyPath, then values' shape, then non-empty, then languages). */
function argsRefusal(args: Record<string, unknown>, deps: TranslationDeps): string | null {
  if (!isKeyPath(args.keyPath)) return KEY_PATH_REQUIRED
  if (!isTextRecord(args.values)) return VALUES_INVALID
  return localesRefusal(args.values, deps)
}

const namespaceOf = (namespace: unknown): string =>
  typeof namespace === 'string' && namespace ? namespace : DEFAULT_NAMESPACE

type SystemTranslation = { category: string, isOverrideable: boolean } | null

const isLocked = (system: SystemTranslation): boolean => !!system && !system.isOverrideable

/** The default row's category, else the key's first part (table.search → table). */
const categoryOf = (system: SystemTranslation, keyPath: string): string => system?.category ?? keyPath.split('.')[0]!

export async function setTranslationTool(
  ctx: PagesAccess | undefined,
  args: { team: string, keyPath: string, values: Record<string, string>, namespace?: string },
  deps: TranslationDeps
): Promise<PagesToolResult> {
  const team = await translationTeam(ctx, args.team, deps)
  return isResult(team) ? team : setValidTranslation(team, ctx!.userId, args, deps)
}

async function setValidTranslation(team: PagesToolTeam, userId: string, args: Record<string, unknown>, deps: TranslationDeps): Promise<PagesToolResult> {
  const refusal = argsRefusal(args, deps)
  if (refusal) return fail(refusal)
  const target = { teamId: team.id, userId, keyPath: args.keyPath as string, namespace: namespaceOf(args.namespace), values: args.values as Record<string, string> }
  return setOverrideableTranslation(target, deps)
}

/** Refuse a locked default (nothing written), else save and answer with the row. */
async function setOverrideableTranslation(target: OverrideTarget, deps: TranslationDeps): Promise<PagesToolResult> {
  const system = await deps.findSystemTranslation(target.keyPath, target.namespace)
  if (isLocked(system)) return fail(TRANSLATION_LOCKED_ERROR)
  const saved = await writeOverride(target, categoryOf(system, target.keyPath), deps)
  return ok({
    translation: { keyPath: saved.keyPath, namespace: saved.namespace, category: saved.category, values: saved.values },
    note: `Saved; shows in Admin → Translations and on the site. ${TRANSLATION_NO_DELETE_NOTE}`
  })
}

interface OverrideTarget {
  teamId: string
  userId: string
  keyPath: string
  namespace: string
  values: Record<string, string>
}

/** Merge into this team's override, or create it; a unique-index race re-reads and merges once. */
async function writeOverride(target: OverrideTarget, category: string, deps: TranslationDeps): Promise<TeamOverrideRow> {
  const existing = await deps.findTeamOverride(target.teamId, target.keyPath, target.namespace)
  return existing ? mergeOverride(target, existing, deps) : createOverride(target, category, deps)
}

async function createOverride(target: OverrideTarget, category: string, deps: TranslationDeps): Promise<TeamOverrideRow> {
  try {
    const created = await deps.createOverride({
      userId: target.userId, teamId: target.teamId, namespace: target.namespace,
      keyPath: target.keyPath, category, values: target.values, isOverrideable: true
    })
    await emit(deps, 'i18n:translation-ui:created', target, created.id)
    return created
  }
  catch (e) {
    return mergeAfterRace(target, e, deps)
  }
}

/** A unique-index race: re-read the row the other write made and merge into it once; any other error is thrown. */
async function mergeAfterRace(target: OverrideTarget, e: unknown, deps: TranslationDeps): Promise<TeamOverrideRow> {
  const raced = isUniqueViolation(e) ? await deps.findTeamOverride(target.teamId, target.keyPath, target.namespace) : null
  if (!raced) throw e
  return mergeOverride(target, raced, deps)
}

async function mergeOverride(target: OverrideTarget, existing: TeamOverrideRow, deps: TranslationDeps): Promise<TeamOverrideRow> {
  const merged = { ...existing.values, ...target.values }
  const updated = await deps.updateOverrideValues(target.teamId, existing.id, merged)
  await emit(deps, 'i18n:translation-ui:updated', target, existing.id)
  return updated ?? { ...existing, values: merged }
}

/** A failing listener never fails the write. */
async function emit(deps: TranslationDeps, type: TranslationOperation['type'], target: OverrideTarget, translationId: string): Promise<void> {
  try {
    await deps.emitOperation({ type, teamId: target.teamId, userId: target.userId, metadata: { translationId, keyPath: target.keyPath } })
  }
  catch {
    // best-effort, like the endpoints' hook
  }
}
