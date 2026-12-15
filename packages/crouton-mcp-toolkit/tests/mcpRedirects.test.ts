/**
 * #5023 — `list_redirects` / `add_redirect` / `update_redirect`: Claude lists,
 * adds and edits a site's redirects under the Redirects screen's rule
 * (`site:manage`), with crouton-core redirectValidation.ts's rules, one
 * redirect per old address, the cache cleared after each write, one Activité
 * entry per change — and nothing that deletes.
 *
 * T1 runs `listRedirectsTool` / `addRedirectTool` / `updateRedirectTool` — the
 * functions the registered tools call — with in-memory spy deps. T3 runs the
 * REAL `redirectDeps()` with crouton-core's schema, crouton-auth's DB and
 * drizzle mocked (they need a live D1/SQLite; the same mocking as
 * mcpSiteInfoSettings.test.ts) and the Nitro auto-imports stubbed. The handler
 * wiring is in mcpPagesHandlers.test.ts (T2).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  NOTHING_TO_CHANGE_ERROR,
  REDIRECT_NOT_FOUND,
  REDIRECT_PATH_INVALID,
  REDIRECT_STATUS_INVALID,
  TEAM_SETTINGS_NO_ACCESS_ERROR,
  addRedirectTool,
  listRedirectsTool,
  redirectExists,
  updateRedirectTool,
  type NewRedirect,
  type RedirectChanges,
  type RedirectDeps,
  type RedirectRow
} from '../server/mcp-pages/lib/core-settings'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

function makeDeps(opts: { allowed?: boolean, rows?: RedirectRow[], createThrows?: unknown, unknownTeam?: boolean } = {}) {
  const rows: RedirectRow[] = structuredClone(opts.rows ?? [])
  const calls: string[] = []
  const track = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => vi.fn((...args: A) => { calls.push(name); return fn(...args) })
  let next = 1
  const deps = {
    findTeam: track('findTeam', async (idOrSlug: string) => (idOrSlug === 'team-a' && !opts.unknownTeam ? { id: 'team_A', slug: 'team-a', name: 'Test 1' } : null)),
    can: track('can', async () => opts.allowed ?? true),
    listRedirects: track('listRedirects', async (teamId: string) => rows.filter(r => r.teamId === teamId)),
    findRedirect: track('findRedirect', async (teamId: string, id: string) => rows.find(r => r.teamId === teamId && r.id === id) ?? null),
    findRedirectByFrom: track('findRedirectByFrom', async (teamId: string, fromPath: string) => rows.find(r => r.teamId === teamId && r.fromPath === fromPath) ?? null),
    createRedirect: track('createRedirect', async (row: NewRedirect): Promise<RedirectRow> => {
      if (opts.createThrows) throw opts.createThrows
      const created = { id: `r${next++}`, ...row } as RedirectRow
      rows.push(created)
      return created
    }),
    updateRedirect: track('updateRedirect', async (teamId: string, id: string, changes: RedirectChanges, userId: string): Promise<RedirectRow | null> => {
      const i = rows.findIndex(r => r.teamId === teamId && r.id === id)
      if (i < 0) return null
      rows[i] = { ...rows[i]!, ...changes, updatedBy: userId }
      return rows[i]!
    }),
    invalidateRedirects: track('invalidateRedirects', (): void => {}),
    recordActivity: track('recordActivity', async (_input: Parameters<RedirectDeps['recordActivity']>[0]): Promise<void> => {})
  } satisfies RedirectDeps
  return { deps, rows, calls }
}

const text = (res: { content: { text: string }[] }) => res.content[0]!.text
const json = (res: { content: { text: string }[] }) => JSON.parse(text(res))

const existing: RedirectRow = { id: 'r_old', teamId: 'team_A', fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true, updatedBy: 'someone' }
const otherTeam: RedirectRow = { id: 'r_b', teamId: 'team_B', fromPath: '/b', toPath: '/bb', statusCode: '302', isActive: true }

describe('add_redirect (addRedirectTool)', () => {
  // covers: T1
  it('an admin add of /old → /new is stored as 301, active, owned and created by the user; cache cleared once; one create Activité entry', async () => {
    const { deps, rows } = makeDeps()
    const res = await addRedirectTool(ctx, { team: 'team-a', fromPath: '/old', toPath: '/new' }, deps)
    expect(res.isError).toBeUndefined()
    expect(rows).toHaveLength(1)
    expect(deps.createRedirect).toHaveBeenCalledWith({
      teamId: 'team_A', owner: 'user_1', createdBy: 'user_1', updatedBy: 'user_1',
      fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true
    })
    expect(deps.invalidateRedirects).toHaveBeenCalledTimes(1)
    expect(deps.recordActivity).toHaveBeenCalledTimes(1)
    expect(deps.recordActivity).toHaveBeenCalledWith({ teamId: 'team_A', operation: 'create', itemId: rows[0]!.id, after: rows[0], userId: 'user_1', consentId: 'tok_1' })
    expect(json(res).redirect.fromPath).toBe('/old')
  })

  // covers: T1
  it('stores a number status code as its string', async () => {
    const { deps, rows } = makeDeps()
    await addRedirectTool(ctx, { team: 'team-a', fromPath: '/a', toPath: '/b', statusCode: 308, isActive: false }, deps)
    expect(rows[0]).toMatchObject({ statusCode: '308', isActive: false })
  })

  // covers: T1
  it.each([
    ['toPath https://evil.com', { fromPath: '/old', toPath: 'https://evil.com' }, REDIRECT_PATH_INVALID('toPath')],
    ['fromPath //x', { fromPath: '//x', toPath: '/new' }, REDIRECT_PATH_INVALID('fromPath')],
    ['statusCode 404', { fromPath: '/old', toPath: '/new', statusCode: 404 }, REDIRECT_STATUS_INVALID],
    ['no fromPath', { toPath: '/new' }, REDIRECT_PATH_INVALID('fromPath')],
    ['fromPath with a backslash', { fromPath: '/a\\b', toPath: '/new' }, REDIRECT_PATH_INVALID('fromPath')],
    ['toPath with a control character', { fromPath: '/old', toPath: '/a\u0007b' }, REDIRECT_PATH_INVALID('toPath')],
    ['isActive "yes"', { fromPath: '/old', toPath: '/new', isActive: 'yes' }, 'isActive must be true or false']
  ])('refuses %s with its reason; no create, cache clear or Activité', async (_label, fields, reason) => {
    const { deps, rows } = makeDeps()
    const res = await addRedirectTool(ctx, { team: 'team-a', ...fields }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(reason)
    expect(rows).toEqual([])
    expect(deps.createRedirect).not.toHaveBeenCalled()
    expect(deps.invalidateRedirects).not.toHaveBeenCalled()
    expect(deps.recordActivity).not.toHaveBeenCalled()
  })

  // covers: T1
  it('a second add from /old is refused as a duplicate, nothing written', async () => {
    const { deps } = makeDeps({ rows: [existing] })
    const res = await addRedirectTool(ctx, { team: 'team-a', fromPath: '/old', toPath: '/elsewhere' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe('there is already a redirect from /old')
    expect(deps.createRedirect).not.toHaveBeenCalled()
    expect(deps.invalidateRedirects).not.toHaveBeenCalled()
  })

  // covers: T1
  it('gives the same message when the write hits the unique index (a race), drizzle-style', async () => {
    const dbError = Object.assign(new Error('Failed query: insert into "crouton_redirects" …'), { cause: new Error('UNIQUE constraint failed: crouton_redirects.teamId, crouton_redirects.fromPath') })
    const { deps } = makeDeps({ createThrows: dbError })
    const res = await addRedirectTool(ctx, { team: 'team-a', fromPath: '/old', toPath: '/new' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(redirectExists('/old'))
    expect(deps.invalidateRedirects).not.toHaveBeenCalled()
    expect(deps.recordActivity).not.toHaveBeenCalled()
  })

  // covers: T1
  it('re-throws any other write error', async () => {
    const { deps } = makeDeps({ createThrows: new Error('disk full') })
    await expect(addRedirectTool(ctx, { team: 'team-a', fromPath: '/old', toPath: '/new' }, deps)).rejects.toThrow('disk full')
  })

  // covers: T1
  it('a failing Activité write does not fail the add', async () => {
    const { deps, rows } = makeDeps()
    deps.recordActivity.mockImplementation(async () => { throw new Error('events down') })
    const res = await addRedirectTool(ctx, { team: 'team-a', fromPath: '/old', toPath: '/new' }, deps)
    expect(res.isError).toBeUndefined()
    expect(rows).toHaveLength(1)
  })
})

describe('update_redirect (updateRedirectTool)', () => {
  // covers: T1
  it('isActive false changes only isActive; cache cleared once; one update entry with before and after', async () => {
    const { deps, rows } = makeDeps({ rows: [existing] })
    const res = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_old', isActive: false }, deps)
    expect(res.isError).toBeUndefined()
    expect(deps.updateRedirect).toHaveBeenCalledWith('team_A', 'r_old', { isActive: false }, 'user_1')
    expect(rows[0]).toEqual({ ...existing, isActive: false, updatedBy: 'user_1' })
    expect(deps.invalidateRedirects).toHaveBeenCalledTimes(1)
    expect(deps.recordActivity).toHaveBeenCalledTimes(1)
    expect(deps.recordActivity).toHaveBeenCalledWith({ teamId: 'team_A', operation: 'update', itemId: 'r_old', before: existing, after: rows[0], userId: 'user_1', consentId: 'tok_1' })
  })

  // covers: T1
  it('another team\'s id gives "redirect not found" with no write', async () => {
    const { deps, rows } = makeDeps({ rows: [existing, otherTeam] })
    const res = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_b', isActive: false }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(REDIRECT_NOT_FOUND)
    expect(deps.updateRedirect).not.toHaveBeenCalled()
    expect(deps.invalidateRedirects).not.toHaveBeenCalled()
    expect(rows[1]).toEqual(otherTeam)
  })

  // covers: T1
  it('no fields gives "nothing to change"', async () => {
    const { deps } = makeDeps({ rows: [existing] })
    const res = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_old' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(NOTHING_TO_CHANGE_ERROR)
    expect(deps.updateRedirect).not.toHaveBeenCalled()
  })

  // covers: T1
  it('refuses a bad toPath, and a fromPath another redirect of the team already uses', async () => {
    const second: RedirectRow = { ...existing, id: 'r_2', fromPath: '/two' }
    const { deps } = makeDeps({ rows: [existing, second] })
    const bad = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_old', toPath: 'https://evil.com' }, deps)
    expect(text(bad)).toBe(REDIRECT_PATH_INVALID('toPath'))
    const clash = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_old', fromPath: '/two' }, deps)
    expect(text(clash)).toBe(redirectExists('/two'))
    expect(deps.updateRedirect).not.toHaveBeenCalled()
    // its own fromPath is not a clash
    const same = await updateRedirectTool(ctx, { team: 'team-a', id: 'r_old', fromPath: '/old', statusCode: '302' }, deps)
    expect(same.isError).toBeUndefined()
  })
})

describe('list_redirects (listRedirectsTool)', () => {
  // covers: T1
  it('returns this team\'s redirects only', async () => {
    const { deps } = makeDeps({ rows: [existing, otherTeam] })
    const res = await listRedirectsTool(ctx, { team: 'team-a' }, deps)
    expect(json(res).redirects).toEqual([existing])
    expect(deps.listRedirects).toHaveBeenCalledWith('team_A')
  })
})

describe('rule: only a site admin/owner, checked before anything else', () => {
  const runs = [
    ['list_redirects', (d: RedirectDeps, c: typeof ctx | undefined) => listRedirectsTool(c, { team: 'team-a' }, d)],
    ['add_redirect', (d: RedirectDeps, c: typeof ctx | undefined) => addRedirectTool(c, { team: 'team-a', fromPath: '/old', toPath: '/new' }, d)],
    ['update_redirect', (d: RedirectDeps, c: typeof ctx | undefined) => updateRedirectTool(c, { team: 'team-a', id: 'r_old', isActive: false }, d)]
  ] as const

  // covers: T1
  it.each(runs)('%s: a member (no site:manage) gets TEAM_SETTINGS_NO_ACCESS_ERROR; only findTeam and can are called', async (_name, run) => {
    const { deps, calls, rows } = makeDeps({ allowed: false, rows: [existing] })
    const res = await run(deps, ctx)
    expect(res.isError).toBe(true)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(calls).toEqual(['findTeam', 'can'])
    expect(rows).toEqual([existing])
  })

  // covers: T1
  it.each(runs)('%s: an unknown team looks the same as not allowed', async (_name, run) => {
    const { deps, calls } = makeDeps({ unknownTeam: true })
    const res = await run(deps, ctx)
    expect(text(res)).toBe(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(calls).toEqual(['findTeam'])
  })

  // covers: T1
  it.each(runs)('%s: no sign-in is refused before any dep', async (_name, run) => {
    const { deps, calls } = makeDeps()
    const res = await run(deps, undefined)
    expect(text(res)).toBe(NO_ACCESS_ERROR)
    expect(calls).toEqual([])
  })
})

// ─── Real deps ───────────────────────────────────────────────────────────────
const real = vi.hoisted(() => {
  const ops: { op: string, values?: Record<string, unknown>, where?: unknown }[] = []
  const returning = (row: Record<string, unknown>) => ({ returning: async () => [row] })
  return {
    ops,
    db: {
      select: () => {
        const query = {
          from: () => query,
          where: (cond: unknown) => { ops.push({ op: 'select', where: cond }); return Object.assign(Promise.resolve([]), { limit: async () => [] }) }
        }
        return query
      },
      insert: () => ({
        values: (values: Record<string, unknown>) => { ops.push({ op: 'insert', values }); return returning({ id: 'r1', ...values }) }
      }),
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: (cond: unknown) => { ops.push({ op: 'update', values, where: cond }); return returning({ id: 'r1', ...values }) }
        })
      })
    }
  }
})

vi.mock('@fyit/crouton-core/server/database/schema/redirects', () => ({
  croutonRedirects: { id: 'r.id', teamId: 'r.teamId', fromPath: 'r.fromPath' }
}))
vi.mock('@fyit/crouton-auth/server/utils/database', () => ({ useDB: () => real.db }))
vi.mock('@fyit/crouton-auth/server/utils/permissions', () => ({ can: vi.fn(async () => true) }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'organization.id' },
  teamSettings: { teamId: 'team_settings.team_id' },
  user: { id: 'user.id', name: 'user.name', email: 'user.email' },
  oauthConsent: { id: 'oauthConsent.id', clientId: 'oauthConsent.clientId' },
  oauthClient: { clientId: 'oauthClient.clientId', name: 'oauthClient.name' }
}))
vi.mock('drizzle-orm', () => ({
  eq: (col: unknown, val: unknown) => ({ eq: [col, val] }),
  and: (...conds: unknown[]) => ({ and: conds })
}))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamById: vi.fn(),
  getTeamBySlug: vi.fn(async () => null),
  canEditPages: vi.fn(),
  getUserTeamsDirect: vi.fn()
}))
vi.mock('../server/mcp-pages/lib/team-lookup', () => ({ pagesTeamDeps: () => ({ findTeam: vi.fn() }) }))

describe('redirectDeps (real wiring)', () => {
  let invalidate: ReturnType<typeof vi.fn>
  let callHook: ReturnType<typeof vi.fn>
  beforeEach(() => {
    real.ops.length = 0
    invalidate = vi.fn()
    callHook = vi.fn(async () => {})
    vi.stubGlobal('invalidateRedirectCache', invalidate)
    vi.stubGlobal('useNitroApp', () => ({ hooks: { callHook } }))
    vi.stubGlobal('useDB', () => ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ name: 'Ann', email: 'ann@x' }] }) }) }) }))
  })
  afterEach(() => vi.unstubAllGlobals())

  // covers: T3
  it('createRedirect inserts with owner, createdBy, updatedBy (and updatedAt) and returns the row', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    const row = { teamId: 'team_A', owner: 'u1', createdBy: 'u1', updatedBy: 'u1', fromPath: '/old', toPath: '/new', statusCode: '301', isActive: true }
    const created = await redirectDeps().createRedirect(row)
    expect(real.ops[0]!.op).toBe('insert')
    expect(real.ops[0]!.values).toMatchObject(row)
    expect(real.ops[0]!.values!.updatedAt).toBeInstanceOf(Date)
    expect(created.id).toBe('r1')
  })

  // covers: T3
  it('updateRedirect filters on both id and teamId and sets updatedBy', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    await redirectDeps().updateRedirect('team_A', 'r1', { isActive: false }, 'u2')
    const op = real.ops[0]!
    expect(op.op).toBe('update')
    expect(op.values).toMatchObject({ isActive: false, updatedBy: 'u2' })
    expect(op.where).toEqual({ and: [{ eq: ['r.id', 'r1'] }, { eq: ['r.teamId', 'team_A'] }] })
  })

  // covers: T3
  it('findRedirect is scoped to the team', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    expect(await redirectDeps().findRedirect('team_A', 'r1')).toBeNull()
    expect(real.ops[0]!.where).toEqual({ and: [{ eq: ['r.teamId', 'team_A'] }, { eq: ['r.id', 'r1'] }] })
  })

  // covers: T3
  it('invalidateRedirects calls crouton-core\'s invalidateRedirectCache', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    await redirectDeps().invalidateRedirects()
    expect(invalidate).toHaveBeenCalledTimes(1)
  })

  // covers: T3
  it('recordActivity calls crouton:activity with collection croutonRedirects, source claude and no event', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    await redirectDeps().recordActivity({ teamId: 'team_A', operation: 'create', itemId: 'r1', after: { id: 'r1' }, userId: 'u1' })
    expect(callHook).toHaveBeenCalledTimes(1)
    const [hook, payload] = callHook.mock.calls[0]!
    expect(hook).toBe('crouton:activity')
    expect(payload).toMatchObject({ collection: 'croutonRedirects', source: 'claude', actor: { userId: 'u1', name: 'Ann' } })
    expect(payload).not.toHaveProperty('event')
    expect(payload).not.toHaveProperty('metadata')
  })

  // covers: T6 (#5100)
  it('recordActivity forwards consentId: the hook gets metadata.agent from the consent → client lookup', async () => {
    const consentRows = [{ clientId: 'cl1', name: 'Claude' }]
    vi.stubGlobal('useDB', () => ({
      select: (cols: Record<string, unknown>) => {
        const isConsent = 'clientId' in cols
        const limit = async () => (isConsent ? consentRows : [{ name: 'Ann', email: 'ann@x' }])
        const where = () => ({ limit })
        return { from: () => ({ where, leftJoin: () => ({ where }) }) }
      }
    }))
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    await redirectDeps().recordActivity({ teamId: 'team_A', operation: 'create', itemId: 'r1', after: { id: 'r1' }, userId: 'u1', consentId: 'tok_1' })
    const [, payload] = callHook.mock.calls[0]!
    expect(payload).toMatchObject({
      collection: 'croutonRedirects',
      source: 'claude',
      metadata: { agent: { consentId: 'tok_1', clientId: 'cl1', name: 'Claude' } }
    })
  })

  // covers: T3
  it('rule: no dep deletes or removes a redirect', async () => {
    const { redirectDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    expect(Object.keys(redirectDeps()).filter(key => /delete|remove/i.test(key))).toEqual([])
  })
})
