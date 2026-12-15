/**
 * The real deps for the translation tools (#5042), over crouton-i18n's query
 * helpers (`server/utils/translationsQueries.ts`).
 *
 * Those helpers are reached as Nitro AUTO-IMPORTS, not a package import:
 * `@fyit/crouton-i18n` is not a dependency of this toolkit, but every crouton
 * app extends crouton-core, which extends crouton-i18n, so its server utils are
 * auto-imported in the app's Nitro build (and in the toolkit's own `nuxt
 * prepare`) — the same way `redirectDeps()` calls `invalidateRedirectCache()`.
 *
 * `findTeam` / `can` are the core-settings ones (crouton-auth). `findTeamOverride`
 * reads `getTeamTranslations(teamId)`, which filters on the team, so it can never
 * return another team's row; `updateOverrideValues` only ever gets an id that
 * came from it. There is no delete here, on purpose.
 *
 * `defaultTexts` (#5085) is crouton-i18n's `loadDefaultTexts(useEvent(), locale)`
 * (also an auto-import): the merged language files for one language, read from
 * `@nuxtjs/i18n`'s server context on this request. `useEvent()` works because
 * `module.ts` turns on Nitro's `asyncContext`.
 */
import { coreSettingsDeps } from './core-settings-deps'
import type { NewTeamOverride, TeamOverrideRow, TranslationDeps, TranslationListRow } from './translations'

export function translationDeps(): TranslationDeps {
  const { findTeam, can } = coreSettingsDeps()
  return {
    findTeam,
    can,
    supportedLocales: () =>
      (useRuntimeConfig() as { croutonI18n?: { supportedLocales?: string[] } }).croutonI18n?.supportedLocales ?? [],
    listTranslations: async (teamId, locale) =>
      await getSystemTranslationsWithTeamOverrides(teamId, locale) as TranslationListRow[],
    defaultTexts: async locale => await loadDefaultTexts(useEvent(), locale),
    findSystemTranslation: async (keyPath, namespace) => {
      const row = await getSystemTranslationByKeyPath(keyPath, namespace)
      return row ? { category: row.category, isOverrideable: !!row.isOverrideable } : null
    },
    findTeamOverride: async (teamId, keyPath, namespace) => {
      const rows = await getTeamTranslations(teamId) as TeamOverrideRow[]
      return rows.find(r => r.keyPath === keyPath && r.namespace === namespace) ?? null
    },
    createOverride: async (row: NewTeamOverride) => await createTranslation(row) as TeamOverrideRow,
    // `id` always comes from findTeamOverride(teamId, …), so it is this team's row
    updateOverrideValues: async (_teamId, id, values) =>
      (await updateTranslation(id, { values }) as TeamOverrideRow | undefined) ?? null,
    emitOperation: async (input) => {
      await useNitroApp().hooks.callHook('crouton:operation', { ...input, source: 'crouton-mcp-toolkit' })
    }
  }
}
