/**
 * #4609 — `update_team`, the first core-settings tool: renames a team under the
 * Team settings screen's rule (`team:manage`, Settings.vue `validate()`).
 *
 * T1–T6 run `updateTeamTool` — the function the registered `update_team` tool
 * calls — with mocked deps (no DB). The last block runs the REAL deps
 * (`coreSettingsDeps`) with crouton-auth's DB / permissions mocked (they need a
 * live D1/SQLite; their real queries run in crouton-auth's own tests), to prove
 * the write sets ONLY `organization.name` for that team id. The handler wiring
 * (tool registered, refused without sign-in) is in mcpPagesHandlers.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  TEAM_SETTINGS_NO_ACCESS_ERROR,
  updateTeamTool,
  type CoreSettingsDeps
} from '../server/mcp-pages/lib/core-settings'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'
import type { PagesToolTeam } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

function makeDeps(allowed = true) {
  const teams: PagesToolTeam[] = [
    { id: 'team_A', slug: 'team-a', name: 'Test 1' },
    { id: 'team_B', slug: 'team-b', name: 'Other' }
  ]
  const deps = {
    findTeam: vi.fn(async (idOrSlug: string) => {
      const t = teams.find(x => x.id === idOrSlug) ?? teams.find(x => x.slug === idOrSlug)
      return t ? { ...t } : null
    }),
    can: vi.fn(async () => allowed),
    renameTeam: vi.fn(async (teamId: string, name: string) => {
      const t = teams.find(x => x.id === teamId)
      if (!t) return null
      t.name = name
      return { ...t }
    })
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
    expect(deps.renameTeam).toHaveBeenCalledTimes(1)
    expect(deps.renameTeam).toHaveBeenCalledWith('team_A', 'Kermis Test')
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
    expect(deps.renameTeam).not.toHaveBeenCalled()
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
    expect(deps.renameTeam).not.toHaveBeenCalled()
  })

  // covers: T4
  it('unknown team: refused with the same text as not-allowed, nothing written', async () => {
    const { deps } = makeDeps(true)
    const res = await updateTeamTool(ctx, { team: 'nope', name: 'Kermis Test' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(deps.can).not.toHaveBeenCalled()
    expect(deps.renameTeam).not.toHaveBeenCalled()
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
    expect(deps.renameTeam).not.toHaveBeenCalled()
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
    expect(deps.renameTeam).toHaveBeenCalledWith('team_A', name)
  })

  // covers: T6
  it('team named by slug works the same as by id', async () => {
    const byId = makeDeps(true)
    const bySlug = makeDeps(true)
    const a = await updateTeamTool(ctx, { team: 'team_A', name: 'Kermis Test' }, byId.deps)
    const b = await updateTeamTool(ctx, { team: 'team-a', name: 'Kermis Test' }, bySlug.deps)
    expect(text(b)).toBe(text(a))
    expect(bySlug.deps.can).toHaveBeenCalledWith('team_A', 'user_1', 'team:manage')
    expect(bySlug.deps.renameTeam).toHaveBeenCalledWith('team_A', 'Kermis Test')
  })
})

// ─── the real deps ──────────────────────────────────────────────────────────

const real = vi.hoisted(() => {
  const sets: unknown[] = []
  const wheres: unknown[] = []
  return {
    sets,
    wheres,
    can: vi.fn(async () => true),
    getTeamById: vi.fn(async (_e: unknown, id: string) => (id === 'team_A' ? { id: 'team_A', slug: 'team-a', name: 'Renamed' } : null)),
    getTeamBySlug: vi.fn(async () => null),
    db: {
      update: vi.fn(() => ({
        set: (values: unknown) => {
          sets.push(values)
          return { where: async (cond: unknown) => { wheres.push(cond) } }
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
  beforeEach(() => vi.stubGlobal('useEvent', () => ({})))
  afterEach(() => vi.unstubAllGlobals())

  // covers: T7
  it('renameTeam sets ONLY organization.name for that team id, then re-reads the team', async () => {
    const { coreSettingsDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    const res = await updateTeamTool(ctx, { team: 'team_A', name: 'Renamed' }, coreSettingsDeps())
    expect(res.isError).toBeUndefined()
    expect(real.can).toHaveBeenCalledWith('team_A', 'user_1', 'team:manage')
    expect(real.db.update).toHaveBeenCalledWith({ __table: 'organization', id: 'organization.id' })
    expect(real.sets).toEqual([{ name: 'Renamed' }])
    expect(real.wheres).toEqual([{ eq: ['organization.id', 'team_A'] }])
    expect(JSON.parse(text(res))).toMatchObject({ id: 'team_A', slug: 'team-a', name: 'Renamed' })
  })
})
