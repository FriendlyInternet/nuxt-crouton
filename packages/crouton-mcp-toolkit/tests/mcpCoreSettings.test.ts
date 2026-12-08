/**
 * #4609 / #4932 — `update_team`, the first core-settings tool: changes a team's
 * name, web address (slug) and/or logo under the Team settings screen's rule
 * (`team:manage`, Settings.vue `validate()`).
 *
 * T1–T6 and T8–T16 run `updateTeamTool` — the function the registered
 * `update_team` tool calls — with mocked deps (no DB). The last block runs the
 * REAL deps (`coreSettingsDeps`) with crouton-auth's DB / permissions / team
 * lookups mocked (they need a live D1/SQLite; their real queries run in
 * crouton-auth's own tests), to prove the write sets ONLY the given keys for
 * that team id. The handler wiring (tool registered, refused without sign-in)
 * is in mcpPagesHandlers.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  DEFAULT_TEAM_SLUG_ERROR,
  LOGO_INVALID,
  NOTHING_TO_CHANGE_ERROR,
  SLUG_INVALID,
  SLUG_REQUIRED,
  SLUG_TAKEN_ERROR,
  TEAM_SETTINGS_NO_ACCESS_ERROR,
  updateTeamTool,
  type CoreSettingsDeps,
  type CoreSettingsTeam,
  type TeamChanges
} from '../server/mcp-pages/lib/core-settings'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

function makeDeps(allowed = true, defaultSlug?: string) {
  const teams: CoreSettingsTeam[] = [
    { id: 'team_A', slug: 'team-a', name: 'Test 1', logo: '/images/old.png' },
    { id: 'team_B', slug: 'team-b', name: 'Other', logo: null }
  ]
  const deps = {
    findTeam: vi.fn(async (idOrSlug: string) => {
      const t = teams.find(x => x.id === idOrSlug) ?? teams.find(x => x.slug === idOrSlug)
      return t ? { id: t.id, slug: t.slug, name: t.name } : null
    }),
    can: vi.fn(async () => allowed),
    updateTeam: vi.fn(async (teamId: string, changes: TeamChanges): Promise<CoreSettingsTeam | null> => {
      const t = teams.find(x => x.id === teamId)
      if (!t) return null
      Object.assign(t, changes)
      return { ...t }
    }),
    slugTaken: vi.fn(async (slug: string, exceptTeamId: string) => teams.some(x => x.slug === slug && x.id !== exceptTeamId)),
    defaultTeamSlug: vi.fn(() => defaultSlug)
  } satisfies CoreSettingsDeps
  return { deps, teams }
}

function text(res: { content: { text: string }[] }) {
  return res.content[0]!.text
}

describe('update_team (updateTeamTool)', () => {
  // covers: T1
  it('admin/owner + valid name: writes the name for that team only and returns it', async () => {
    const { deps, teams } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', name: 'Kermis Test' }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledTimes(1)
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { name: 'Kermis Test' })
    expect(JSON.parse(text(res))).toMatchObject({ id: 'team_A', slug: 'team-a', name: 'Kermis Test' })
    expect(teams[1]!.name).toBe('Other')
  })

  // covers: T2
  it('member (can → false): refused, nothing written, asked for team:manage', async () => {
    const { deps, teams } = makeDeps(false)
    const res = await updateTeamTool(ctx, { team: 'team_A', name: 'Kermis Test' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(deps.can).toHaveBeenCalledWith('team_A', 'user_1', 'team:manage')
    expect(deps.updateTeam).not.toHaveBeenCalled()
    expect(teams[0]!.name).toBe('Test 1')
  })

  // covers: T3
  it('not signed in: the no-access error, nothing looked up or written', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(undefined, { team: 'team_A', name: 'Kermis Test' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(NO_ACCESS_ERROR)
    expect(deps.findTeam).not.toHaveBeenCalled()
    expect(deps.can).not.toHaveBeenCalled()
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T4
  it('unknown team: refused with the same text as not-allowed, nothing written', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'nope', name: 'Kermis Test' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(deps.can).not.toHaveBeenCalled()
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T5
  it.each([
    ['1 char', 'K', 'name must be at least 2 characters'],
    ['51 chars', 'x'.repeat(51), 'name must be at most 50 characters'],
    ['only spaces', '    ', 'name is required'],
    ['empty', '', 'name is required']
  ])('name of %s is refused with a reason, nothing written', async (_label, name, reason) => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', name }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(reason)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T5
  it.each([
    ['2 chars', 'Ab'],
    ['50 chars', 'y'.repeat(50)],
    ['space-led 2 chars (length on the name as given, like the screen)', ' A']
  ])('name of %s is accepted and saved as given', async (_label, name) => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', name }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { name })
  })

  // covers: T6
  it('team named by slug works the same as by id', async () => {
    const byId = makeDeps(true)
    const bySlug = makeDeps(true)
    const a = await updateTeamTool(ctx, { team: 'team_A', name: 'Kermis Test' }, byId.deps)
    const b = await updateTeamTool(ctx, { team: 'team-a', name: 'Kermis Test' }, bySlug.deps)
    expect(text(b)).toBe(text(a))
    expect(bySlug.deps.can).toHaveBeenCalledWith('team_A', 'user_1', 'team:manage')
    expect(bySlug.deps.updateTeam).toHaveBeenCalledWith('team_A', { name: 'Kermis Test' })
  })

  // covers: T8
  it('admin + valid new slug: written, returns the new slug and a note naming both addresses', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-new' }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { slug: 'team-new' })
    const body = JSON.parse(text(res))
    expect(body.slug).toBe('team-new')
    expect(body.note).toContain('/team-a')
    expect(body.note).toContain('/team-new')
    expect(body.note).toContain('web address changed')
  })

  // covers: T9
  it.each(['Bad Slug', '-abc', 'abc-'])('slug %j is refused with the screen\'s reason, nothing written', async (slug) => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(SLUG_INVALID)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T9
  it.each([['empty', ''], ['only spaces', '   ']])('%s slug is refused as required, nothing written', async (_label, slug) => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(SLUG_REQUIRED)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T10
  it('slug used by another team: refused as taken, nothing written', async () => {
    const { deps, teams } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-b' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(SLUG_TAKEN_ERROR)
    expect(deps.slugTaken).toHaveBeenCalledWith('team-b', 'team_A')
    expect(deps.updateTeam).not.toHaveBeenCalled()
    expect(teams[0]!.slug).toBe('team-a')
  })

  // covers: T10
  it('a UNIQUE clash wrapped the way drizzle wraps it (text only on cause) is refused as taken', async () => {
    const { deps } = makeDeps(true)
    deps.updateTeam.mockRejectedValueOnce(Object.assign(
      new Error('Failed query: update "organization" set "slug" = ? where "organization"."id" = ?\nparams: x,b'),
      { cause: new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: organization.slug') }
    ))
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-race' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(SLUG_TAKEN_ERROR)
  })

  // covers: T10
  it('an unrelated wrapped database error is re-thrown', async () => {
    const { deps } = makeDeps(true)
    const err = Object.assign(new Error('Failed query: update "organization" …\nparams: x,b'), { cause: new Error('SQLITE_BUSY: database is locked') })
    deps.updateTeam.mockRejectedValueOnce(err)
    await expect(updateTeamTool(ctx, { team: 'team_A', slug: 'team-race' }, deps)).rejects.toBe(err)
  })

  // covers: T11
  it('slug equal to the team\'s own: allowed, slugTaken not asked, no address note', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-a' }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.slugTaken).not.toHaveBeenCalled()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { slug: 'team-a' })
    expect(JSON.parse(text(res)).note).not.toContain('web address changed')
  })

  // covers: T12
  it.each(['/images/x.png', 'https://x/y.png'])('logo %j is written and returned', async (logo) => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', logo }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { logo })
    expect(JSON.parse(text(res)).logo).toBe(logo)
  })

  // covers: T12
  it('logo ftp://x is refused, nothing written', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', logo: 'ftp://x' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(LOGO_INVALID)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T13
  it('empty logo with a new name: only the name is written, the old logo stays', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', name: 'New', logo: '' }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', { name: 'New' })
    expect(JSON.parse(text(res)).logo).toBe('/images/old.png')
  })

  // covers: T13
  it('empty logo alone: nothing to change', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', logo: '' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(NOTHING_TO_CHANGE_ERROR)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T14
  it('the app\'s default team: a new slug is refused, nothing written', async () => {
    const { deps } = makeDeps(true, 'team-a')
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-new' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(DEFAULT_TEAM_SLUG_ERROR)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T14
  it.each([
    ['only a new name', { name: 'New name' }],
    ['only a new logo', { logo: '/images/new.png' }]
  ])('the app\'s default team with %s is written', async (_label, change) => {
    const { deps } = makeDeps(true, 'team-a')
    const res = await updateTeamTool(ctx, { team: 'team_A', ...change }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateTeam).toHaveBeenCalledWith('team_A', change)
  })

  // covers: T15
  it('no name, slug or logo: nothing to change', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'team_A' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(NOTHING_TO_CHANGE_ERROR)
    expect(deps.updateTeam).not.toHaveBeenCalled()
  })

  // covers: T16
  it('member with an invalid slug: the no-access refusal, not the slug rule', async () => {
    const { deps } = makeDeps(false)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'Bad Slug' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(deps.updateTeam).not.toHaveBeenCalled()
    expect(deps.slugTaken).not.toHaveBeenCalled()
  })
})

// ─── the real deps ──────────────────────────────────────────────────────────

const real = vi.hoisted(() => {
  const sets: unknown[] = []
  const wheres: unknown[] = []
  const team = { id: 'team_A', slug: 'team-a', name: 'Test 1', logo: null as string | null }
  return {
    sets,
    wheres,
    team,
    can: vi.fn(async () => true),
    getTeamById: vi.fn(async (_e: unknown, id: string) => (id === team.id ? { ...team } : null)),
    getTeamBySlug: vi.fn(async (_e: unknown, slug: string) => (slug === team.slug ? { ...team } : null)),
    db: {
      update: vi.fn(() => ({
        set: (values: Record<string, unknown>) => {
          sets.push(values)
          return { where: async (cond: unknown) => { wheres.push(cond); Object.assign(team, values) } }
        }
      }))
    }
  }
})

vi.mock('@fyit/crouton-auth/server/utils/permissions', () => ({ can: real.can }))
vi.mock('@fyit/crouton-auth/server/utils/database', () => ({ useDB: () => real.db }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({ organization: { __table: 'organization', id: 'organization.id' } }))
vi.mock('drizzle-orm', () => ({ eq: (col: unknown, val: unknown) => ({ eq: [col, val] }) }))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamById: real.getTeamById,
  getTeamBySlug: real.getTeamBySlug,
  canEditPages: vi.fn(),
  getUserTeamsDirect: vi.fn()
}))

describe('coreSettingsDeps (real wiring)', () => {
  beforeEach(() => {
    vi.stubGlobal('useEvent', () => ({}))
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { crouton: { auth: { teams: { defaultTeamSlug: 'main' } } } } }))
  })
  afterEach(() => vi.unstubAllGlobals())

  // covers: T7
  it('updateTeam sets ONLY the given keys for that team id, then re-reads the team with its logo', async () => {
    const { coreSettingsDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    const deps = coreSettingsDeps()
    expect(deps.defaultTeamSlug()).toBe('main')
    expect(await deps.slugTaken('team-a', 'team_A')).toBe(false)
    expect(await deps.slugTaken('team-a', 'team_X')).toBe(true)
    const res = await updateTeamTool(ctx, { team: 'team_A', slug: 'team-new', logo: '/images/x.png' }, deps)
    expect(res.isError).toBeUndefined()
    expect(real.can).toHaveBeenCalledWith('team_A', 'user_1', 'team:manage')
    expect(real.db.update).toHaveBeenCalledWith({ __table: 'organization', id: 'organization.id' })
    expect(real.sets).toEqual([{ slug: 'team-new', logo: '/images/x.png' }])
    expect(real.wheres).toEqual([{ eq: ['organization.id', 'team_A'] }])
    expect(JSON.parse(text(res))).toMatchObject({ id: 'team_A', slug: 'team-new', name: 'Test 1', logo: '/images/x.png' })
  })
})
