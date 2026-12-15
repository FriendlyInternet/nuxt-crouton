/**
 * #5042 — `list_translations` / `set_translation`: Claude reads and changes a
 * site's interface texts under the Translations screen's rule
 * (`translations:manage`): this team's overrides only, by key, only the site's
 * languages, a locked default refused, languages merged into an existing
 * override, a failing hook listener never failing the save — and no delete.
 *
 * T1 runs `listTranslationsTool` / `setTranslationTool` — the functions the
 * registered tools call — with in-memory spy deps holding rows for two teams.
 * The last block runs the REAL `translationDeps()` with crouton-i18n's query
 * helpers (Nitro auto-imports, they need a live D1/SQLite) stubbed as globals
 * and crouton-auth mocked as in mcpRedirects.test.ts. The handler wiring is in
 * mcpPagesHandlers.test.ts (T2).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { NOTHING_TO_CHANGE_ERROR, TEAM_SETTINGS_NO_ACCESS_ERROR } from '../server/mcp-pages/lib/core-settings'
import {
  KEY_PATH_REQUIRED,
  TRANSLATION_LOCKED_ERROR,
  VALUES_INVALID,
  localesInvalid,
  listTranslationsTool,
  mergeDefaultTexts,
  setTranslationTool,
  type NewTeamOverride,
  type TeamOverrideRow,
  type TranslationDeps,
  type TranslationListRow,
  type TranslationOperation
} from '../server/mcp-pages/lib/translations'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

interface SystemRow { keyPath: string, namespace: string, category: string, values: Record<string, string>, isOverrideable: boolean }

function makeDeps(opts: {
  allowed?: boolean
  unknownTeam?: boolean
  overrides?: TeamOverrideRow[]
  system?: SystemRow[]
  hookThrows?: boolean
  /** The language files' default texts: { locale: { keyPath: text } } (#5085). */
  defaults?: Record<string, Record<string, string>>
} = {}) {
  const overrides: TeamOverrideRow[] = structuredClone(opts.overrides ?? [])
  const system = opts.system ?? []
  const calls: string[] = []
  const hooks: TranslationOperation[] = []
  const track = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => vi.fn((...args: A) => { calls.push(name); return fn(...args) })
  let next = 1
  const deps = {
    findTeam: track('findTeam', async (idOrSlug: string) => (idOrSlug === 'team-a' && !opts.unknownTeam ? { id: 'team_A', slug: 'team-a', name: 'Test 1' } : null)),
    can: track('can', async () => opts.allowed ?? true),
    supportedLocales: track('supportedLocales', () => ['en', 'nl', 'fr']),
    listTranslations: track('listTranslations', async (teamId: string): Promise<TranslationListRow[]> => {
      const mine = overrides.filter(o => o.teamId === teamId)
      const withDefaults = system.filter(s => s.isOverrideable).map((s) => {
        const o = mine.find(m => m.keyPath === s.keyPath && m.namespace === s.namespace)
        return { keyPath: s.keyPath, namespace: s.namespace, category: s.category, systemValues: s.values, teamValues: o?.values ?? null, hasOverride: !!o }
      })
      const orphans = mine.filter(o => !system.some(s => s.keyPath === o.keyPath && s.namespace === o.namespace))
        .map(o => ({ keyPath: o.keyPath, namespace: o.namespace, category: o.category, systemValues: {}, teamValues: o.values, hasOverride: true }))
      return [...withDefaults, ...orphans]
    }),
    defaultTexts: track('defaultTexts', async (locale: string) => opts.defaults?.[locale] ?? {}),
    findSystemTranslation: track('findSystemTranslation', async (keyPath: string, namespace: string) => {
      const s = system.find(r => r.keyPath === keyPath && r.namespace === namespace)
      return s ? { category: s.category, isOverrideable: s.isOverrideable } : null
    }),
    findTeamOverride: track('findTeamOverride', async (teamId: string, keyPath: string, namespace: string) =>
      overrides.find(o => o.teamId === teamId && o.keyPath === keyPath && o.namespace === namespace) ?? null),
    createOverride: track('createOverride', async (row: NewTeamOverride): Promise<TeamOverrideRow> => {
      const created = { id: `tr${next++}`, ...row, updatedAt: new Date(1000) }
      overrides.push(created)
      return created
    }),
    updateOverrideValues: track('updateOverrideValues', async (teamId: string, id: string, values: Record<string, string>) => {
      const i = overrides.findIndex(o => o.teamId === teamId && o.id === id)
      if (i < 0) return null
      overrides[i] = { ...overrides[i]!, values, updatedAt: new Date(2000) }
      return overrides[i]!
    }),
    emitOperation: track('emitOperation', async (input: TranslationOperation) => {
      hooks.push(input)
      if (opts.hookThrows) throw new Error('listener broke')
    })
  } satisfies TranslationDeps
  return { deps, overrides, calls, hooks }
}

const text = (res: { content: { text: string }[] }) => res.content[0]!.text
const json = (res: { content: { text: string }[] }) => JSON.parse(text(res))
const WRITES = ['createOverride', 'updateOverrideValues', 'emitOperation']

describe('set_translation (setTranslationTool)', () => {
  // covers: T1 (a)
  it('(a) an admin sets table.search {nl: Vinden} with no override and no default row: one row created (category table, overrideable), one created hook; list then shows it as changed', async () => {
    const { deps, overrides, hooks } = makeDeps()
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, deps)
    expect(res.isError).toBeUndefined()
    expect(overrides).toHaveLength(1)
    expect(deps.createOverride).toHaveBeenCalledWith({ userId: 'user_1', teamId: 'team_A', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { nl: 'Vinden' }, isOverrideable: true })
    expect(hooks).toEqual([{ type: 'i18n:translation-ui:created', teamId: 'team_A', userId: 'user_1', metadata: { translationId: 'tr1', keyPath: 'table.search' } }])
    expect(json(res).translation).toEqual({ keyPath: 'table.search', namespace: 'ui', category: 'table', values: { nl: 'Vinden' } })

    const list = json(await listTranslationsTool(ctx, { team: 'team-a' }, deps))
    const row = list.translations.find((t: { keyPath: string }) => t.keyPath === 'table.search')
    expect(row.teamValues.nl).toBe('Vinden')
    expect(row.changed).toBe(true)
  })

  // covers: T1 (b)
  it('(b) a second language merges into the same row and fires one updated hook', async () => {
    const { deps, overrides, hooks } = makeDeps()
    await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, deps)
    hooks.length = 0
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { fr: 'Trouver' } }, deps)
    expect(res.isError).toBeUndefined()
    expect(overrides).toHaveLength(1)
    expect(overrides[0]!.id).toBe('tr1')
    expect(overrides[0]!.values).toEqual({ nl: 'Vinden', fr: 'Trouver' })
    expect(deps.updateOverrideValues).toHaveBeenCalledWith('team_A', 'tr1', { nl: 'Vinden', fr: 'Trouver' })
    expect(hooks).toEqual([{ type: 'i18n:translation-ui:updated', teamId: 'team_A', userId: 'user_1', metadata: { translationId: 'tr1', keyPath: 'table.search' } }])
  })

  // covers: T1 (c)
  it('(c) an unknown language is refused naming the site\'s languages; {} is nothing to change; neither writes', async () => {
    const { deps, calls } = makeDeps()
    const bad = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { xx: 'Hm' } }, deps)
    expect(bad.isError).toBe(true)
    expect(text(bad)).toBe(localesInvalid(['en', 'nl', 'fr']))
    expect(text(bad)).toContain('en, nl, fr')
    const empty = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: {} }, deps)
    expect(empty.isError).toBe(true)
    expect(text(empty)).toBe(NOTHING_TO_CHANGE_ERROR)
    expect(calls.filter(c => WRITES.includes(c))).toEqual([])
  })

  // covers: T1 (d)
  it('(d) a default row that is not overrideable is refused as locked, with no create or update', async () => {
    const { deps, calls } = makeDeps({ system: [{ keyPath: 'auth.login', namespace: 'ui', category: 'auth', values: { en: 'Log in' }, isOverrideable: false }] })
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'auth.login', values: { nl: 'Inloggen' } }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TRANSLATION_LOCKED_ERROR)
    expect(calls.filter(c => WRITES.includes(c))).toEqual([])
  })

  // covers: T1 (e)
  it('(e) team_B\'s override of the same key is untouched when team_A sets it: a new team_A row is created', async () => {
    const teamB: TeamOverrideRow = { id: 'trB', teamId: 'team_B', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { nl: 'Zoek B' }, updatedAt: new Date(500) }
    const { deps, overrides } = makeDeps({ overrides: [teamB] })
    const before = structuredClone(overrides.find(o => o.id === 'trB'))
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.createOverride).toHaveBeenCalledTimes(1)
    expect(deps.updateOverrideValues).not.toHaveBeenCalled()
    expect(overrides.filter(o => o.teamId === 'team_A')).toHaveLength(1)
    expect(overrides.find(o => o.id === 'trB')).toEqual(before)
  })

  // covers: T1 (h)
  it('(h) a hook listener that throws does not fail the save', async () => {
    const { deps, overrides } = makeDeps({ hookThrows: true })
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, deps)
    expect(res.isError).toBeUndefined()
    expect(overrides).toHaveLength(1)
    expect(deps.emitOperation).toHaveBeenCalledTimes(1)
  })

  // covers: T1
  it('a unique-index race on create re-reads this team\'s override and merges into it once; any other error is thrown', async () => {
    const { deps, overrides } = makeDeps()
    const raced: TeamOverrideRow = { id: 'trR', teamId: 'team_A', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { fr: 'Trouver' } }
    deps.createOverride.mockImplementationOnce(async () => {
      overrides.push(raced)
      throw new Error('Failed query', { cause: new Error('UNIQUE constraint failed: translations_ui.team_id') })
    })
    const res = await setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateOverrideValues).toHaveBeenCalledWith('team_A', 'trR', { fr: 'Trouver', nl: 'Vinden' })

    const other = makeDeps()
    other.deps.createOverride.mockImplementationOnce(async () => { throw new Error('disk full') })
    await expect(setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { nl: 'Vinden' } }, other.deps)).rejects.toThrow('disk full')
  })

  // covers: T1
  it('a missing keyPath or non-string values are refused before any read', async () => {
    const { deps, calls } = makeDeps()
    expect(text(await setTranslationTool(ctx, { team: 'team-a', keyPath: '', values: { nl: 'x' } }, deps))).toBe(KEY_PATH_REQUIRED)
    expect(text(await setTranslationTool(ctx, { team: 'team-a', keyPath: 'a.b', values: { nl: 3 } as unknown as Record<string, string> }, deps))).toBe(VALUES_INVALID)
    expect(calls).toEqual(['findTeam', 'can', 'findTeam', 'can'])
  })
})

describe('list_translations (listTranslationsTool)', () => {
  // covers: T1 (f)
  it('(f) search matches the team\'s override case-insensitively; team_B\'s rows never appear', async () => {
    const { deps } = makeDeps({
      overrides: [
        { id: 'trA', teamId: 'team_A', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { nl: 'Vinden' } },
        { id: 'trB', teamId: 'team_B', namespace: 'ui', keyPath: 'table.find', category: 'table', values: { nl: 'Vind B' } }
      ],
      system: [{ keyPath: 'form.save', namespace: 'ui', category: 'form', values: { en: 'Save' }, isOverrideable: true }]
    })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'vind' }, deps))
    expect(res.translations).toEqual([{ keyPath: 'table.search', namespace: 'ui', category: 'table', systemValues: {}, teamValues: { nl: 'Vinden' }, changed: true }])
    expect(res.total).toBe(1)
    expect(res.more).toBe(0)
    const all = json(await listTranslationsTool(ctx, { team: 'team-a' }, deps))
    expect(all.translations.map((t: { keyPath: string }) => t.keyPath).sort()).toEqual(['form.save', 'table.search'])
    const unchanged = all.translations.find((t: { keyPath: string }) => t.keyPath === 'form.save')
    expect(unchanged).toMatchObject({ teamValues: {}, changed: false })
    const byCategory = json(await listTranslationsTool(ctx, { team: 'team-a', category: 'form' }, deps))
    expect(byCategory.translations.map((t: { keyPath: string }) => t.keyPath)).toEqual(['form.save'])
  })

  // covers: T1 (f)
  it('(f) 150 matching rows → 100 returned, more: 50', async () => {
    const system = Array.from({ length: 150 }, (_, i) => ({ keyPath: `table.k${i}`, namespace: 'ui', category: 'table', values: { en: `Vind ${i}` }, isOverrideable: true }))
    const { deps } = makeDeps({ system })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'VIND' }, deps))
    expect(res.translations).toHaveLength(100)
    expect(res.total).toBe(150)
    expect(res.more).toBe(50)
    expect(res.note).toContain('set the text back to its default instead')
  })
})

describe('list_translations search over the language files (#5085)', () => {
  const keys = (res: { translations: { keyPath: string }[] }) => res.translations.map(t => t.keyPath)
  const NL_DEFAULTS = { 'table.search': 'Zoeken', 'common.search': 'Zoeken' }

  // covers: T2 (c)
  it('(c) search Zoeken in nl with no database rows finds table.search from the language files', async () => {
    const { deps } = makeDeps({ defaults: { nl: NL_DEFAULTS } })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'Zoeken', locale: 'nl' }, deps))
    expect(keys(res)).toContain('table.search')
    expect(res.translations.find((t: { keyPath: string }) => t.keyPath === 'table.search')).toEqual({
      keyPath: 'table.search', namespace: 'ui', category: 'table', systemValues: { nl: 'Zoeken' }, teamValues: {}, changed: false
    })
    expect(deps.defaultTexts).toHaveBeenCalledWith('nl')
    expect(deps.defaultTexts).toHaveBeenCalledTimes(1)
  })

  // covers: T2 (d), T2 (e)
  it('(d)(e) this team\'s change Vinden is found with its default Zoeken; another team\'s Trouver never is', async () => {
    const { deps } = makeDeps({
      defaults: { nl: NL_DEFAULTS, fr: { 'table.search': 'Rechercher' } },
      overrides: [
        { id: 'trA', teamId: 'team_A', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { nl: 'Vinden' } },
        { id: 'trB', teamId: 'team_B', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { fr: 'Trouver' } }
      ]
    })
    const found = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'Vinden' }, deps))
    expect(found.translations).toEqual([{ keyPath: 'table.search', namespace: 'ui', category: 'table', systemValues: { nl: 'Zoeken', fr: 'Rechercher' }, teamValues: { nl: 'Vinden' }, changed: true }])
    expect(deps.defaultTexts.mock.calls.map(c => c[0])).toEqual(['en', 'nl', 'fr'])
    const other = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'Trouver' }, deps))
    expect(other.translations).toEqual([])
    expect(other.total).toBe(0)
  })

  // covers: T2 (f)
  it('(f) an unknown locale is refused with the site\'s languages before defaultTexts / listTranslations', async () => {
    const { deps, calls } = makeDeps({ defaults: { nl: NL_DEFAULTS } })
    const res = await listTranslationsTool(ctx, { team: 'team-a', locale: 'xx' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(localesInvalid(['en', 'nl', 'fr']))
    const searching = await listTranslationsTool(ctx, { team: 'team-a', locale: 'xx', search: 'Zoeken' }, deps)
    expect(text(searching)).toBe(localesInvalid(['en', 'nl', 'fr']))
    expect(calls).not.toContain('defaultTexts')
    expect(calls).not.toContain('listTranslations')
  })

  // covers: T2 (f)
  it('(f) a member without translations:manage is refused before defaultTexts / listTranslations', async () => {
    const { deps, calls } = makeDeps({ allowed: false, defaults: { nl: NL_DEFAULTS } })
    const res = await listTranslationsTool(ctx, { team: 'team-a', search: 'Zoeken', locale: 'nl' }, deps)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(calls).toEqual(['findTeam', 'can'])
  })

  // covers: T2 (g)
  it('(g) one text, three keys: all three returned with total 3, and description + note tell Claude to ask the owner', async () => {
    const { deps } = makeDeps({ defaults: { nl: { 'common.search': 'Zoeken', 'table.search': 'Zoeken', 'pages.editor.search': 'Zoeken' } } })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'Zoeken' }, deps))
    expect(keys(res).sort()).toEqual(['common.search', 'pages.editor.search', 'table.search'])
    expect(res.total).toBe(3)
    expect(res.more).toBe(0)
    const ask = 'when more than one key matches, show the owner the matching keys and ask which one to change before calling set_translation'
    expect(res.note).toContain(ask)
    expect(res.note).not.toContain('not listed')
    // The registered tool (its deps module needs Nitro's virtual page catalog, so it is mocked here)
    vi.doMock('../server/mcp-pages/lib/deps', () => ({ pagesAccess: () => undefined }))
    vi.stubGlobal('defineMcpTool', (def: unknown) => def)
    try {
      const { default: tool } = await import('../server/mcp-pages/tools/list-translations')
      const description = (tool as unknown as { description: string }).description
      expect(description).toContain(ask)
      expect(description).not.toContain('not listed')
    }
    finally {
      vi.doUnmock('../server/mcp-pages/lib/deps')
      vi.unstubAllGlobals()
    }
  })

  // covers: T2 (i)
  it('(i) a database default lacking nl gets nl from the files; a database-only key is still listed', async () => {
    const { deps } = makeDeps({
      system: [
        { keyPath: 'table.search', namespace: 'ui', category: 'table', values: { en: 'Search' }, isOverrideable: true },
        { keyPath: 'custom.zoekveld', namespace: 'ui', category: 'custom', values: { en: 'Zoek here' }, isOverrideable: true }
      ],
      defaults: { nl: { 'table.search': 'Zoeken', 'table.zoek': 'Zoek' } }
    })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'zoek' }, deps))
    const row = res.translations.find((t: { keyPath: string }) => t.keyPath === 'table.search')
    expect(row.systemValues).toEqual({ en: 'Search', nl: 'Zoeken' })
    expect(keys(res).sort()).toEqual(['custom.zoekveld', 'table.search', 'table.zoek'])
  })

  // covers: T2 (j)
  it('(j) without search: exactly the 3 site changes, defaultTexts never called', async () => {
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k.k${i}`, `Text ${i}`]))
    const overrides: TeamOverrideRow[] = ['a.one', 'a.two', 'a.three'].map((keyPath, i) => ({ id: `o${i}`, teamId: 'team_A', namespace: 'ui', keyPath, category: 'a', values: { nl: `x${i}` } }))
    const { deps, calls } = makeDeps({ overrides, defaults: { en: many, nl: many, fr: many } })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a' }, deps))
    expect(keys(res).sort()).toEqual(['a.one', 'a.three', 'a.two'])
    expect(res.total).toBe(3)
    expect(calls).not.toContain('defaultTexts')
  })

  // covers: T2 (k)
  it('(k) 150 matches of which 2 are site changes: both changes are inside the 100 rows returned', async () => {
    const files = Object.fromEntries(Array.from({ length: 148 }, (_, i) => [`table.k${i}`, `Zoeken ${i}`]))
    const overrides: TeamOverrideRow[] = [
      { id: 'o1', teamId: 'team_A', namespace: 'ui', keyPath: 'z.last1', category: 'z', values: { nl: 'Zoeken mine 1' } },
      { id: 'o2', teamId: 'team_A', namespace: 'ui', keyPath: 'z.last2', category: 'z', values: { nl: 'Zoeken mine 2' } }
    ]
    const { deps } = makeDeps({ overrides, defaults: { nl: files } })
    const res = json(await listTranslationsTool(ctx, { team: 'team-a', search: 'zoeken', locale: 'nl' }, deps))
    expect(res.total).toBe(150)
    expect(res.translations).toHaveLength(100)
    expect(res.more).toBe(50)
    expect(keys(res)).toEqual(expect.arrayContaining(['z.last1', 'z.last2']))
  })

  // covers: T2 (i)
  it('mergeDefaultTexts keeps a database row\'s own values over the files and puts changed rows first (stable)', () => {
    const rows: TranslationListRow[] = [
      { keyPath: 'a.x', namespace: 'ui', category: 'a', systemValues: { nl: 'Eigen' }, teamValues: null, hasOverride: false },
      { keyPath: 'a.y', namespace: 'ui', category: 'a', systemValues: {}, teamValues: { nl: 'Mijn' }, hasOverride: true }
    ]
    const merged = mergeDefaultTexts(rows, { nl: { 'a.x': 'Bestand', 'b.z': 'Nieuw' }, en: { 'a.x': 'File' } })
    expect(merged.map(r => r.keyPath)).toEqual(['a.y', 'a.x', 'b.z'])
    expect(merged[1]!.systemValues).toEqual({ nl: 'Eigen', en: 'File' })
    expect(merged[2]).toEqual({ keyPath: 'b.z', namespace: 'ui', category: 'b', systemValues: { nl: 'Nieuw' }, teamValues: null, hasOverride: false })
  })
})

describe('the translations:manage gate', () => {
  const cases = [
    ['list_translations', (deps: TranslationDeps) => listTranslationsTool(ctx, { team: 'team-a' }, deps)],
    ['set_translation', (deps: TranslationDeps) => setTranslationTool(ctx, { team: 'team-a', keyPath: 'table.search', values: { xx: 'bad' } }, deps)]
  ] as const

  // covers: T1 (g)
  it.each(cases)('(g) %s: can false → refused, can checked before any other dep, nothing written', async (_name, run) => {
    const { deps, calls } = makeDeps({ allowed: false })
    const res = await run(deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(calls).toEqual(['findTeam', 'can'])
    expect(deps.can).toHaveBeenCalledWith('team_A', 'user_1', 'translations:manage')
  })

  // covers: T1 (g)
  it.each(cases)('(g) %s: an unknown team → the same refusal, nothing else called', async (_name, run) => {
    const { deps, calls } = makeDeps({ unknownTeam: true })
    const res = await run(deps)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(calls).toEqual(['findTeam'])
  })

  // covers: T1 (g)
  it('no sign-in → the sign-in refusal for both tools, no dep called', async () => {
    const { deps, calls } = makeDeps()
    expect(text(await listTranslationsTool(undefined, { team: 'team-a' }, deps))).toBe(NO_ACCESS_ERROR)
    expect(text(await setTranslationTool(undefined, { team: 'team-a', keyPath: 'a.b', values: { nl: 'x' } }, deps))).toBe(NO_ACCESS_ERROR)
    expect(calls).toEqual([])
  })
})

vi.mock('@fyit/crouton-auth/server/utils/permissions', () => ({ can: vi.fn(async () => true) }))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamById: vi.fn(),
  getTeamBySlug: vi.fn(async () => null),
  canEditPages: vi.fn(),
  getUserTeamsDirect: vi.fn()
}))
vi.mock('../server/mcp-pages/lib/team-lookup', () => ({ pagesTeamDeps: () => ({ findTeam: vi.fn() }) }))

describe('translationDeps (real wiring)', () => {
  let getTeamTranslations: ReturnType<typeof vi.fn>
  let callHook: ReturnType<typeof vi.fn>
  let updateTranslation: ReturnType<typeof vi.fn>
  let getSystemTranslationsWithTeamOverrides: ReturnType<typeof vi.fn>
  let getSystemTranslationByKeyPath: ReturnType<typeof vi.fn>
  beforeEach(() => {
    getTeamTranslations = vi.fn(async () => [
      { id: 'x1', teamId: 'team_A', namespace: 'other', keyPath: 'table.search', category: 'table', values: { nl: 'Andere' } },
      { id: 'x2', teamId: 'team_A', namespace: 'ui', keyPath: 'table.search', category: 'table', values: { nl: 'Vinden' } }
    ])
    callHook = vi.fn(async () => {})
    updateTranslation = vi.fn(async (id: string, u: { values: Record<string, string> }) => ({ id, values: u.values }))
    getSystemTranslationsWithTeamOverrides = vi.fn(async () => [])
    getSystemTranslationByKeyPath = vi.fn(async () => ({ category: 'auth', isOverrideable: false, values: {} }))
    vi.stubGlobal('getTeamTranslations', getTeamTranslations)
    vi.stubGlobal('getSystemTranslationsWithTeamOverrides', getSystemTranslationsWithTeamOverrides)
    vi.stubGlobal('getSystemTranslationByKeyPath', getSystemTranslationByKeyPath)
    vi.stubGlobal('createTranslation', vi.fn(async (row: NewTeamOverride) => ({ id: 'new', ...row })))
    vi.stubGlobal('updateTranslation', updateTranslation)
    vi.stubGlobal('useRuntimeConfig', () => ({ croutonI18n: { supportedLocales: ['en', 'nl', 'fr'] } }))
    vi.stubGlobal('useNitroApp', () => ({ hooks: { callHook } }))
  })

  // covers: T2
  it('defaultTexts(\'nl\') calls crouton-i18n\'s loadDefaultTexts with this request\'s event', async () => {
    const event = { context: {} }
    const loadDefaultTexts = vi.fn(async () => ({ 'table.search': 'Zoeken' }))
    vi.stubGlobal('useEvent', () => event)
    vi.stubGlobal('loadDefaultTexts', loadDefaultTexts)
    const { translationDeps } = await import('../server/mcp-pages/lib/translations-deps')
    expect(await translationDeps().defaultTexts('nl')).toEqual({ 'table.search': 'Zoeken' })
    expect(loadDefaultTexts).toHaveBeenCalledWith(event, 'nl')
  })
  afterEach(() => vi.unstubAllGlobals())

  // covers: T1
  it('findTeamOverride asks getTeamTranslations for that team and ignores another namespace', async () => {
    const { translationDeps } = await import('../server/mcp-pages/lib/translations-deps')
    const row = await translationDeps().findTeamOverride('team_A', 'table.search', 'ui')
    expect(getTeamTranslations).toHaveBeenCalledWith('team_A')
    expect(row?.id).toBe('x2')
    expect(await translationDeps().findTeamOverride('team_A', 'table.search', 'nope')).toBeNull()
  })

  // covers: T1
  it('supportedLocales reads croutonI18n.supportedLocales (and is empty without it)', async () => {
    const { translationDeps } = await import('../server/mcp-pages/lib/translations-deps')
    expect(translationDeps().supportedLocales()).toEqual(['en', 'nl', 'fr'])
    vi.stubGlobal('useRuntimeConfig', () => ({}))
    expect(translationDeps().supportedLocales()).toEqual([])
  })

  // covers: T1
  it('the other deps call crouton-i18n\'s helpers; emitOperation fires crouton:operation with the toolkit as source', async () => {
    const { translationDeps } = await import('../server/mcp-pages/lib/translations-deps')
    const d = translationDeps()
    await d.listTranslations('team_A', 'nl')
    expect(getSystemTranslationsWithTeamOverrides).toHaveBeenCalledWith('team_A', 'nl')
    expect(await d.findSystemTranslation('auth.login', 'ui')).toEqual({ category: 'auth', isOverrideable: false })
    expect(getSystemTranslationByKeyPath).toHaveBeenCalledWith('auth.login', 'ui')
    await d.updateOverrideValues('team_A', 'x2', { nl: 'Vinden' })
    expect(updateTranslation).toHaveBeenCalledWith('x2', { values: { nl: 'Vinden' } })
    await d.emitOperation({ type: 'i18n:translation-ui:created', teamId: 'team_A', userId: 'u1', metadata: { translationId: 'x2', keyPath: 'table.search' } })
    expect(callHook).toHaveBeenCalledWith('crouton:operation', { type: 'i18n:translation-ui:created', teamId: 'team_A', userId: 'u1', metadata: { translationId: 'x2', keyPath: 'table.search' }, source: 'crouton-mcp-toolkit' })
  })

  // covers: T1
  it('there is no delete: no dep key mentions delete, and neither source file names crouton-i18n\'s delete helper', async () => {
    const { translationDeps } = await import('../server/mcp-pages/lib/translations-deps')
    expect(Object.keys(translationDeps()).filter(k => /delete/i.test(k))).toEqual([])
    for (const file of ['translations.ts', 'translations-deps.ts']) {
      const src = readFileSync(resolve(__dirname, '../server/mcp-pages/lib', file), 'utf8')
      expect(src, file).not.toContain('deleteTranslation')
    }
  })
})
