/**
 * #4983 — `read_theme` / `update_theme`: read and change a site's look under
 * the Look and feel screen's rule (`site:manage`), with theme.patch.ts's
 * values, only the themes this app ships, colours/radius only on the custom
 * theme, and a merge (never a replace) of the stored themeSettings.
 *
 * T1–T7 and T9–T11 run `readThemeTool` / `updateThemeTool` — the functions the
 * registered tools call — with in-memory deps. The last block runs the REAL
 * deps (`coreSettingsDeps`) with crouton-auth's DB mocked (it needs a live
 * D1/SQLite; the same mocking as mcpCoreSettings.test.ts), to prove the
 * insert-vs-update write and the preset filter over crouton-themes' real
 * registry. The handler wiring is in mcpPagesHandlers.test.ts (T12).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  ALLOW_USER_THEMES_INVALID,
  ALLOW_USER_THEMES_NOTE,
  NOTHING_TO_CHANGE_ERROR,
  PRIMARY_INVALID,
  RADIUS_INVALID,
  TEAM_SETTINGS_NO_ACCESS_ERROR,
  presetInvalid,
  readThemeTool,
  shippedThemePresets,
  updateThemeTool,
  type ThemeSettings,
  type ThemeSettingsDeps
} from '../server/mcp-pages/lib/core-settings'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

function makeDeps(opts: { allowed?: boolean, stored?: ThemeSettings, presets?: string[] } = {}) {
  const store = new Map<string, ThemeSettings>()
  if (opts.stored) store.set('team_A', { ...opts.stored })
  const writes: { teamId: string, settings: ThemeSettings }[] = []
  const deps = {
    findTeam: vi.fn(async (idOrSlug: string) => (idOrSlug === 'team_A' || idOrSlug === 'team-a' ? { id: 'team_A', slug: 'team-a', name: 'Test 1' } : null)),
    can: vi.fn(async () => opts.allowed ?? true),
    readThemeSettings: vi.fn(async (teamId: string) => store.get(teamId) ?? null),
    writeThemeSettings: vi.fn(async (teamId: string, settings: ThemeSettings) => {
      writes.push({ teamId, settings })
      store.set(teamId, settings)
    }),
    availablePresets: vi.fn(() => opts.presets ?? ['custom'])
  } satisfies ThemeSettingsDeps
  return { deps, store, writes }
}

const text = (res: { content: { text: string }[] }) => res.content[0]!.text

describe('update_theme (updateThemeTool)', () => {
  // covers: T1
  it('merges one value into the stored settings, keeping the rest', async () => {
    const { deps, store } = makeDeps({ stored: { preset: 'custom', radius: 0.25 } })
    const res = await updateThemeTool(ctx, { team: 'team-a', primary: 'blue' }, deps)
    expect(res.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ preset: 'custom', radius: 0.25, primary: 'blue' })
    expect(JSON.parse(text(res)).note).not.toContain(ALLOW_USER_THEMES_NOTE)
  })

  // covers: T2 (rule)
  it('refuses colours while a named theme is active, naming it and how to switch, and writes nothing', async () => {
    const { deps, writes, store } = makeDeps({ stored: { preset: 'ko', radius: 0.25 }, presets: ['custom', 'ko'] })
    const res = await updateThemeTool(ctx, { team: 'team-a', primary: 'blue' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toContain('"ko"')
    expect(text(res)).toContain('preset: \'custom\'')
    expect(writes).toEqual([])
    expect(store.get('team_A')).toEqual({ preset: 'ko', radius: 0.25 })
  })

  // covers: T3
  it('allows switching to custom and setting a colour in one call', async () => {
    const { deps, store } = makeDeps({ stored: { preset: 'ko' }, presets: ['custom', 'ko'] })
    const res = await updateThemeTool(ctx, { team: 'team-a', preset: 'custom', primary: 'blue' }, deps)
    expect(res.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ preset: 'custom', primary: 'blue' })
  })

  // covers: T4 (rule)
  it('refuses a theme this app does not ship, listing the allowed ones; writes a shipped one', async () => {
    const only = makeDeps()
    const refused = await updateThemeTool(ctx, { team: 'team-a', preset: 'ko' }, only.deps)
    expect(refused.isError).toBe(true)
    expect(text(refused)).toBe(presetInvalid(['custom']))
    expect(text(refused)).toContain('custom')
    expect(only.writes).toEqual([])

    const shipped = makeDeps({ presets: ['custom', 'ko'] })
    const res = await updateThemeTool(ctx, { team: 'team-a', preset: 'ko' }, shipped.deps)
    expect(res.isError).toBeUndefined()
    expect(shipped.store.get('team_A')).toEqual({ preset: 'ko' })
  })

  // covers: T6
  it.each([
    [{ primary: 'brown' }, PRIMARY_INVALID],
    [{ radius: 0.3 }, RADIUS_INVALID],
    [{ preset: 'Bad Preset' }, presetInvalid(['custom'])],
    [{ preset: 42 }, presetInvalid(['custom'])],
    [{ allowUserThemes: 'yes' }, ALLOW_USER_THEMES_INVALID]
  ])('refuses %o with its own reason and writes nothing', async (change, reason) => {
    const { deps, writes } = makeDeps({ stored: { preset: 'custom' } })
    const res = await updateThemeTool(ctx, { team: 'team-a', ...change }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(reason)
    expect(writes).toEqual([])
  })

  // covers: T6
  it('the reasons name the field and its allowed values', () => {
    expect(PRIMARY_INVALID).toContain('primary')
    expect(PRIMARY_INVALID).toContain('emerald')
    expect(RADIUS_INVALID).toContain('0.375')
  })

  // covers: T7
  it('no fields → nothing to change, nothing written', async () => {
    const { deps, writes } = makeDeps()
    const res = await updateThemeTool(ctx, { team: 'team-a' }, deps)
    expect(text(res)).toBe(NOTHING_TO_CHANGE_ERROR)
    expect(writes).toEqual([])
  })

  // covers: T9 (rule)
  it('a member (no site:manage) is refused for both tools, even with invalid values, and nothing is written', async () => {
    const { deps, writes } = makeDeps({ allowed: false, stored: { preset: 'custom' } })
    const upd = await updateThemeTool(ctx, { team: 'team-a', primary: 'brown', preset: 'Bad Preset' }, deps)
    expect(text(upd)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    const read = await readThemeTool(ctx, { team: 'team-a' }, deps)
    expect(text(read)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(deps.can).toHaveBeenCalledWith('team_A', 'user_1', 'site:manage')
    expect(deps.readThemeSettings).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })

  // covers: T9
  it('an unknown team looks the same as not allowed; no sign-in is refused', async () => {
    const { deps } = makeDeps()
    expect(text(await updateThemeTool(ctx, { team: 'nope', primary: 'blue' }, deps))).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(text(await updateThemeTool(undefined, { team: 'team-a', primary: 'blue' }, deps))).toBe(NO_ACCESS_ERROR)
    expect(text(await readThemeTool(undefined, { team: 'team-a' }, deps))).toBe(NO_ACCESS_ERROR)
  })

  // covers: T11
  it('allowUserThemes is stored with any theme, and the result says the Look and feel screen resets it', async () => {
    const { deps, store } = makeDeps({ stored: { preset: 'ko' }, presets: ['custom', 'ko'] })
    const res = await updateThemeTool(ctx, { team: 'team-a', allowUserThemes: false }, deps)
    expect(res.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ preset: 'ko', allowUserThemes: false })
    expect(JSON.parse(text(res)).note).toContain(ALLOW_USER_THEMES_NOTE)
  })
})

describe('read_theme (readThemeTool)', () => {
  // covers: T10
  it('returns the stored settings, the allowed values from the app, and that colours apply on custom', async () => {
    const { deps } = makeDeps({ stored: { preset: 'custom', primary: 'green' }, presets: ['custom', 'ko'] })
    const data = JSON.parse(text(await readThemeTool(ctx, { team: 'team-a' }, deps)))
    expect(data.settings).toEqual({ preset: 'custom', primary: 'green' })
    expect(data.allowed.preset).toEqual(['custom', 'ko'])
    expect(data.allowed.primary).toHaveLength(17)
    expect(data.allowed.neutral).toEqual(['slate', 'gray', 'zinc', 'neutral', 'stone'])
    expect(data.allowed.radius).toEqual([0, 0.125, 0.25, 0.375, 0.5])
    expect(data.colorsApply).toBe(true)
  })

  // covers: T10
  it('no stored settings → {} and colours apply; a named theme → colours do not apply', async () => {
    const empty = JSON.parse(text(await readThemeTool(ctx, { team: 'team-a' }, makeDeps().deps)))
    expect(empty.settings).toEqual({})
    expect(empty.colorsApply).toBe(true)
    const ko = JSON.parse(text(await readThemeTool(ctx, { team: 'team-a' }, makeDeps({ stored: { preset: 'ko' } }).deps)))
    expect(ko.colorsApply).toBe(false)
  })

  // covers: T11
  it('the allowUserThemes line carries the Look and feel reset note', async () => {
    const data = JSON.parse(text(await readThemeTool(ctx, { team: 'team-a' }, makeDeps().deps)))
    expect(data.allowed.allowUserThemes).toContain(ALLOW_USER_THEMES_NOTE)
  })
})

describe('shippedThemePresets', () => {
  // covers: T5
  it('tests the checkVariant, not the theme name, and always includes custom', () => {
    const registry = { blackandwhite: { checkVariant: 'bw-solid' }, ko: { checkVariant: 'ko' } }
    expect(shippedThemePresets(registry, { 'bw-solid': {} })).toEqual(['custom', 'blackandwhite'])
    expect(shippedThemePresets(registry, { blackandwhite: {} })).toEqual(['custom'])
    expect(shippedThemePresets(registry, undefined)).toEqual(['custom'])
  })
})

// ─── Real deps ───────────────────────────────────────────────────────────────
const real = vi.hoisted(() => {
  const rows = new Map<string, { teamId: string, themeSettings: unknown }>()
  const ops: { op: string, values: Record<string, unknown> }[] = []
  let filterTeam = ''
  const query = {
    from: () => query,
    where: (cond: { eq: [unknown, string] }) => { filterTeam = cond.eq[1]; return query },
    limit: async () => (rows.has(filterTeam) ? [rows.get(filterTeam)] : [])
  }
  return {
    rows,
    ops,
    can: vi.fn(async () => true),
    db: {
      select: () => query,
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: async (cond: { eq: [unknown, string] }) => {
            ops.push({ op: 'update', values })
            rows.set(cond.eq[1], { teamId: cond.eq[1], themeSettings: values.themeSettings })
          }
        })
      }),
      insert: () => ({
        values: async (values: { teamId: string, themeSettings: unknown }) => {
          ops.push({ op: 'insert', values })
          rows.set(values.teamId, values)
        }
      })
    }
  }
})

vi.mock('@fyit/crouton-auth/server/utils/permissions', () => ({ can: real.can }))
vi.mock('@fyit/crouton-auth/server/utils/database', () => ({ useDB: () => real.db }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'organization.id' },
  teamSettings: { __table: 'team_settings', teamId: 'team_settings.team_id' }
}))
vi.mock('drizzle-orm', () => ({ eq: (col: unknown, val: unknown) => ({ eq: [col, val] }) }))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamById: vi.fn(),
  getTeamBySlug: vi.fn(async (_e: unknown, slug: string) => (slug === 'team-a' ? { id: 'team_A', slug: 'team-a', name: 'Test 1' } : null)),
  canEditPages: vi.fn(),
  getUserTeamsDirect: vi.fn()
}))

describe('coreSettingsDeps theme parts (real wiring)', () => {
  let variants: Record<string, unknown> | undefined
  beforeEach(() => {
    real.rows.clear()
    real.ops.length = 0
    variants = undefined
    vi.stubGlobal('useEvent', () => ({}))
    vi.stubGlobal('useAppConfig', () => ({ ui: { button: { variants: { variant: variants } } } }))
  })
  afterEach(() => vi.unstubAllGlobals())

  // covers: T8
  it('a team without a teamSettings row gets one inserted; with a row it is updated', async () => {
    const { coreSettingsDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    const deps = coreSettingsDeps()
    expect(await deps.readThemeSettings('team_A')).toBeNull()
    await deps.writeThemeSettings('team_A', { primary: 'blue' })
    expect(real.ops).toEqual([{ op: 'insert', values: { teamId: 'team_A', themeSettings: { primary: 'blue' } } }])
    await deps.writeThemeSettings('team_A', { primary: 'green' })
    expect(real.ops[1]!.op).toBe('update')
    expect(real.ops[1]!.values).toMatchObject({ themeSettings: { primary: 'green' } })
    expect(real.ops[1]!.values.updatedAt).toBeInstanceOf(Date)
    expect(await deps.readThemeSettings('team_A')).toEqual({ primary: 'green' })
  })

  // covers: T5
  it('availablePresets reads crouton-themes\' real registry against the app config\'s button variants', async () => {
    const { coreSettingsDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    expect(coreSettingsDeps().availablePresets()).toEqual(['custom'])
    variants = { 'bw-solid': {} }
    expect(coreSettingsDeps().availablePresets()).toEqual(['custom', 'blackandwhite'])
  })
})
