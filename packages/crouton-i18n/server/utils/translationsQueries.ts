import { eq, and, isNull } from 'drizzle-orm'
import { translationsUi } from '../database/schema'
import { organization } from '@fyit/crouton-auth/server/database/schema/auth'
import { createError } from 'nuxt/server'

/**
 * Get team/organization by slug for translations
 * Uses the organization table from the auth schema (teams/organizations are stored in the organization table)
 *
 * NOTE: Named with 'ForTranslations' suffix to avoid conflict with the
 * getTeamBySlug function exported from @crouton/auth
 */
export async function getTeamBySlugForTranslations(slugOrId: string) {
  const db = useDB()

  // Try by slug first, then by ID (SSR may pass UUID before middleware resolves slug)
  const team = await db
    .select()
    .from(organization)
    .where(eq(organization.slug as any, slugOrId))
    .get()
    ?? await db
      .select()
      .from(organization)
      .where(eq(organization.id as any, slugOrId))
      .get()

  if (!team) {
    throw createError({
      status: 404,
      statusText: `Team not found: ${slugOrId}`
    })
  }

  return team
}

function hasLocale(values: unknown, locale: string): boolean {
  return !!values && typeof values === 'object' && locale in (values as Record<string, unknown>)
}

const rowKey = (r: { keyPath: string, namespace: string }) => `${r.keyPath}:${r.namespace}`

const NO_OVERRIDE = { teamValues: null, hasOverride: false, overrideId: null, overrideDescription: null, overrideUpdatedAt: null }

/** The override half of a merged row (all null when the team has no override). */
function overrideFields(override: any) {
  if (!override) return NO_OVERRIDE
  const { teamValues, overrideId, overrideDescription, overrideUpdatedAt } = override
  return { teamValues, hasOverride: true, overrideId, overrideDescription: overrideDescription || null, overrideUpdatedAt: overrideUpdatedAt || null }
}

/** Missing `translations_ui` table → no overrides; defaults resolve from the locale files. */
function isMissingTableError(error: any): boolean {
  return /no such table|translations_ui/i.test(String(error?.message ?? error))
}

/**
 * Default rows with the team's override attached, then every override whose key has
 * no default row at all (returned with empty systemValues — the defaults live in the
 * locale JSON). Overrides of a locked default row are in `systemKeySet` and stay hidden.
 */
function mergeTeamOverrides(systemTranslations: any[], teamOverrides: any[], systemKeySet: Set<string>): any[] {
  const overrideMap = new Map(teamOverrides.map(o => [rowKey(o), o]))
  const withDefaults = systemTranslations.map(s => ({
    keyPath: s.keyPath,
    category: s.category,
    namespace: s.namespace,
    systemValues: s.systemValues,
    systemId: s.systemId,
    isOverrideable: s.isOverrideable,
    ...overrideFields(overrideMap.get(rowKey(s)))
  }))
  const orphans = teamOverrides
    .filter(o => !systemKeySet.has(rowKey(o)))
    .map(o => ({
      keyPath: o.keyPath,
      category: o.category,
      namespace: o.namespace,
      systemValues: {},
      systemId: null,
      isOverrideable: true,
      ...overrideFields(o)
    }))
  return [...withDefaults, ...orphans]
}

/** Keep a row when either its default or its team values have `locale`. */
function filterByLocale(rows: any[], locale?: string): any[] {
  if (!locale) return rows
  return rows.filter(t => hasLocale(t.systemValues, locale) || hasLocale(t.teamValues, locale))
}

/**
 * Get system translations with team overrides
 * This is the critical function that merges system translations with team-specific overrides
 *
 * @param teamId - The team ID to get overrides for
 * @param locale - Optional locale filter (e.g., 'en', 'nl', 'fr')
 * @returns Array of translations with system values and team overrides
 *
 * Graceful degradation (#680): `translations_ui` is owned by crouton-i18n and only
 * holds team OVERRIDES — the UI defaults come from the bundled locale JSON via useT().
 * A fresh app that never created the table (e.g. one that gets i18n transitively via
 * crouton-core but has no override storage yet) must NOT hard-500 here; return empty
 * so the caller falls back to the file-based defaults. The whole body is wrapped so
 * the queries stay `const` (preserving their drizzle-inferred row types for callers).
 */
export async function getSystemTranslationsWithTeamOverrides(teamId: string, locale?: string) {
  const db = useDB()
  try {
    // First, get all overrideable system translations
    const systemTranslations = await db
      .select({
        keyPath: translationsUi.keyPath,
        category: translationsUi.category,
        namespace: translationsUi.namespace,
        systemValues: translationsUi.values,
        systemId: translationsUi.id,
        isOverrideable: translationsUi.isOverrideable
      })
      .from(translationsUi)
      .where(
        and(
          isNull(translationsUi.teamId), // Only system translations
          eq(translationsUi.isOverrideable, true) // Only overrideable ones
        )
      )
      .orderBy(translationsUi.keyPath)

    // Then, get all team overrides for this team
    const teamOverrides = await db
      .select({
        keyPath: translationsUi.keyPath,
        category: translationsUi.category,
        namespace: translationsUi.namespace,
        teamValues: translationsUi.values,
        overrideId: translationsUi.id,
        overrideDescription: translationsUi.description,
        overrideUpdatedAt: translationsUi.updatedAt
      })
      .from(translationsUi)
      .where(eq(translationsUi.teamId, teamId))

    // Every default (teamId IS NULL) row, overrideable or not. An override whose key
    // has no default row is still returned below (defaults normally live in the
    // locale JSON, not the table); one whose default row is locked stays hidden.
    const allSystemKeys = await db
      .select({
        keyPath: translationsUi.keyPath,
        namespace: translationsUi.namespace
      })
      .from(translationsUi)
      .where(isNull(translationsUi.teamId))
    const systemKeySet = new Set<string>(allSystemKeys.map(rowKey))

    const merged = mergeTeamOverrides(systemTranslations, teamOverrides, systemKeySet)
    return filterByLocale(merged, locale)
  } catch (error: any) {
    if (isMissingTableError(error)) return []
    throw error
  }
}

/**
 * Get all system translations (no team overrides)
 */
export async function getSystemTranslations() {
  const db = useDB()

  return await db
    .select()
    .from(translationsUi)
    .where(isNull(translationsUi.teamId))
    .orderBy(translationsUi.keyPath)
}

/**
 * Get all team translations for a specific team
 */
export async function getTeamTranslations(teamId: string) {
  const db = useDB()

  return await db
    .select()
    .from(translationsUi)
    .where(eq(translationsUi.teamId, teamId))
    .orderBy(translationsUi.keyPath)
}

/**
 * Create a new translation (system or team override)
 */
export async function createTranslation(data: {
  userId: string
  teamId?: string | null
  namespace?: string
  keyPath: string
  category: string
  values: Record<string, string>
  description?: string | null
  isOverrideable?: boolean
}) {
  const db = useDB()

  return await db
    .insert(translationsUi)
    .values({
      userId: data.userId,
      teamId: data.teamId || null,
      namespace: data.namespace || 'ui',
      keyPath: data.keyPath,
      category: data.category,
      values: data.values,
      description: data.description,
      isOverrideable: data.isOverrideable ?? true
    })
    .returning()
    .get()
}

/**
 * Update a translation
 */
export async function updateTranslation(id: string, updates: {
  values?: Record<string, string>
  description?: string
  isOverrideable?: boolean
}) {
  const db = useDB()

  return await db
    .update(translationsUi)
    .set(updates)
    .where(eq(translationsUi.id, id))
    .returning()
    .get()
}

/**
 * Delete a translation
 */
export async function deleteTranslation(id: string) {
  const db = useDB()

  return await db
    .delete(translationsUi)
    .where(eq(translationsUi.id, id))
    .returning()
    .get()
}

/**
 * Verify a translation belongs to a specific team
 * Throws 404 error if not found or doesn't belong to team
 */
export async function verifyTeamTranslation(translationId: string, teamId: string) {
  const db = useDB()

  const existing = await db
    .select()
    .from(translationsUi)
    .where(
      and(
        eq(translationsUi.id, translationId),
        eq(translationsUi.teamId, teamId)
      )
    )
    .get()

  if (!existing) {
    throw createError({
      status: 404,
      statusText: 'Translation not found or does not belong to this team'
    })
  }

  return existing
}

/**
 * Get system translation by keyPath and namespace
 */
export async function getSystemTranslationByKeyPath(keyPath: string, namespace: string = 'ui') {
  const db = useDB()

  return await db
    .select()
    .from(translationsUi)
    .where(
      and(
        isNull(translationsUi.teamId),
        eq(translationsUi.keyPath, keyPath),
        eq(translationsUi.namespace, namespace)
      )
    )
    .get()
}
