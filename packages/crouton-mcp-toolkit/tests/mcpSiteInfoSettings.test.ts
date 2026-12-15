/**
 * #5005 — `read_site_info` / `update_site_info`: read and change a site's info
 * under the Site info screen's rule (`site:manage`), with site.patch.ts's
 * email / URL rules, socialLinks merged per key, a favicon that can only be
 * removed, and `publicSiteEnabled` refused.
 *
 * T1 runs `readSiteInfoTool` / `updateSiteInfoTool` — the functions the
 * registered tools call — with in-memory deps. T2 runs the REAL deps
 * (`coreSettingsDeps`) with crouton-auth's DB mocked (it needs a live
 * D1/SQLite; the same mocking as mcpThemeSettings.test.ts), to prove the
 * insert-vs-update write on `siteSettings`. The handler wiring is in
 * mcpPagesHandlers.test.ts (T3).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  CONTACT_EMAIL_INVALID,
  FAVICON_UPLOAD_ONLY,
  NOTHING_TO_CHANGE_ERROR,
  PUBLIC_SITE_ADMIN_ONLY,
  SOCIAL_LINKS_INVALID,
  TEAM_SETTINGS_NO_ACCESS_ERROR,
  readSiteInfoTool,
  updateSiteInfoTool,
  urlInvalid,
  type SiteSettings,
  type SiteSettingsDeps
} from '../server/mcp-pages/lib/core-settings'
import { NO_ACCESS_ERROR } from '../server/mcp-pages/lib/tools'

const ctx = { userId: 'user_1', tokenId: 'tok_1' }

function makeDeps(opts: { allowed?: boolean, stored?: SiteSettings } = {}) {
  const store = new Map<string, SiteSettings>()
  if (opts.stored) store.set('team_A', structuredClone(opts.stored))
  const writes: { teamId: string, settings: SiteSettings }[] = []
  const deps = {
    findTeam: vi.fn(async (idOrSlug: string) => (idOrSlug === 'team_A' || idOrSlug === 'team-a' ? { id: 'team_A', slug: 'team-a', name: 'Test 1' } : null)),
    can: vi.fn(async () => opts.allowed ?? true),
    readSiteSettings: vi.fn(async (teamId: string) => store.get(teamId) ?? null),
    writeSiteSettings: vi.fn(async (teamId: string, settings: SiteSettings) => {
      writes.push({ teamId, settings })
      store.set(teamId, settings)
    })
  } satisfies SiteSettingsDeps
  return { deps, store, writes }
}

const text = (res: { content: { text: string }[] }) => res.content[0]!.text

describe('update_site_info (updateSiteInfoTool)', () => {
  // covers: T1
  it('merges one value into the stored settings, keeping the rest', async () => {
    const { deps, store } = makeDeps({ stored: { calendarUrl: 'https://c' } })
    const res = await updateSiteInfoTool(ctx, { team: 'team-a', contactEmail: 'hi@x.be' }, deps)
    expect(res.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ calendarUrl: 'https://c', contactEmail: 'hi@x.be' })
  })

  // covers: T1
  it('merges socialLinks key by key, and \'\' removes one link', async () => {
    const { deps, store } = makeDeps({ stored: { socialLinks: { facebook: 'https://f' } } })
    await updateSiteInfoTool(ctx, { team: 'team-a', socialLinks: { instagram: 'https://i' } }, deps)
    expect(store.get('team_A')).toEqual({ socialLinks: { facebook: 'https://f', instagram: 'https://i' } })
    await updateSiteInfoTool(ctx, { team: 'team-a', socialLinks: { facebook: '' } }, deps)
    expect(store.get('team_A')).toEqual({ socialLinks: { instagram: 'https://i' } })
    await updateSiteInfoTool(ctx, { team: 'team-a', socialLinks: { instagram: '' } }, deps)
    expect(store.get('team_A')).toEqual({})
  })

  // covers: T1
  it('\'\' clears a value', async () => {
    const { deps, store } = makeDeps({ stored: { contactEmail: 'hi@x.be', newsletterUrl: 'https://n' } })
    const res = await updateSiteInfoTool(ctx, { team: 'team-a', contactEmail: '' }, deps)
    expect(res.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ contactEmail: '', newsletterUrl: 'https://n' })
  })

  // covers: T1
  it('refuses a bad email or URL with the reason and writes nothing', async () => {
    const { deps, writes } = makeDeps()
    const email = await updateSiteInfoTool(ctx, { team: 'team-a', contactEmail: 'not-an-email' }, deps)
    expect(email.isError).toBe(true)
    expect(text(email)).toContain(CONTACT_EMAIL_INVALID)
    const url = await updateSiteInfoTool(ctx, { team: 'team-a', newsletterUrl: 'nope' }, deps)
    expect(url.isError).toBe(true)
    expect(text(url)).toContain(urlInvalid('newsletterUrl'))
    const social = await updateSiteInfoTool(ctx, { team: 'team-a', socialLinks: { myspace: 'https://m' } }, deps)
    expect(text(social)).toContain(SOCIAL_LINKS_INVALID)
    expect(writes).toEqual([])
  })

  // covers: T1
  it('favicon \'\' removes the custom favicon; a favicon URL gets the upload message', async () => {
    const { deps, store, writes } = makeDeps({ stored: { favicon: 'team/icon.png', contactEmail: 'hi@x.be' } })
    const set = await updateSiteInfoTool(ctx, { team: 'team-a', favicon: 'https://x/icon.png' }, deps)
    expect(set.isError).toBe(true)
    expect(text(set)).toContain(FAVICON_UPLOAD_ONLY)
    expect(writes).toEqual([])
    const removed = await updateSiteInfoTool(ctx, { team: 'team-a', favicon: '' }, deps)
    expect(removed.isError).toBeUndefined()
    expect(store.get('team_A')).toEqual({ contactEmail: 'hi@x.be' })
    expect(JSON.parse(text(removed)).customFavicon).toBe(false)
  })

  // covers: T1
  it('publicSiteEnabled gets the admin message and nothing is written', async () => {
    const { deps, writes } = makeDeps()
    const res = await updateSiteInfoTool(ctx, { team: 'team-a', publicSiteEnabled: true, contactEmail: 'hi@x.be' }, deps)
    expect(res.isError).toBe(true)
    expect(text(res)).toContain(PUBLIC_SITE_ADMIN_ONLY)
    expect(writes).toEqual([])
  })

  // covers: T1
  it('no fields → nothing to change', async () => {
    const { deps, writes } = makeDeps()
    const res = await updateSiteInfoTool(ctx, { team: 'team-a' }, deps)
    expect(text(res)).toContain(NOTHING_TO_CHANGE_ERROR)
    expect(writes).toEqual([])
  })

  // covers: T1
  it('a member, an unknown team or no sign-in is refused before any check, writing nothing', async () => {
    const { deps, writes } = makeDeps({ allowed: false })
    const member = await updateSiteInfoTool(ctx, { team: 'team-a', contactEmail: 'not-an-email' }, deps)
    expect(text(member)).toContain(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(text(await readSiteInfoTool(ctx, { team: 'team-a' }, deps))).toContain(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(text(await updateSiteInfoTool(ctx, { team: 'nope', contactEmail: 'hi@x.be' }, makeDeps().deps))).toContain(TEAM_SETTINGS_NO_ACCESS_ERROR)
    expect(text(await updateSiteInfoTool(undefined, { team: 'team-a', contactEmail: 'hi@x.be' }, deps))).toContain(NO_ACCESS_ERROR)
    expect(deps.readSiteSettings).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })
})

describe('read_site_info (readSiteInfoTool)', () => {
  // covers: T1
  it('returns the stored settings plus customFavicon and writes nothing', async () => {
    const stored = { contactEmail: 'hi@x.be', favicon: 'team/icon.png', publicSiteEnabled: true }
    const { deps, writes } = makeDeps({ stored })
    const res = await readSiteInfoTool(ctx, { team: 'team-a' }, deps)
    const body = JSON.parse(text(res))
    expect(body.settings).toEqual(stored)
    expect(body.customFavicon).toBe(true)
    expect(writes).toEqual([])
    const empty = JSON.parse(text(await readSiteInfoTool(ctx, { team: 'team-a' }, makeDeps().deps)))
    expect(empty.settings).toEqual({})
    expect(empty.customFavicon).toBe(false)
  })
})

// ─── Real deps ───────────────────────────────────────────────────────────────
const real = vi.hoisted(() => {
  const rows = new Map<string, Record<string, unknown>>()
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
    db: {
      select: () => query,
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: async (cond: { eq: [unknown, string] }) => {
            ops.push({ op: 'update', values })
            rows.set(cond.eq[1], { ...rows.get(cond.eq[1]), ...values })
          }
        })
      }),
      insert: () => ({
        values: async (values: { teamId: string }) => {
          ops.push({ op: 'insert', values })
          rows.set(values.teamId, values)
        }
      })
    }
  }
})

vi.mock('@fyit/crouton-auth/server/utils/permissions', () => ({ can: vi.fn(async () => true) }))
vi.mock('@fyit/crouton-auth/server/utils/database', () => ({ useDB: () => real.db }))
vi.mock('@fyit/crouton-auth/server/database/schema/auth', () => ({
  organization: { id: 'organization.id' },
  teamSettings: { __table: 'team_settings', teamId: 'team_settings.team_id' }
}))
vi.mock('drizzle-orm', () => ({ eq: (col: unknown, val: unknown) => ({ eq: [col, val] }) }))
vi.mock('@fyit/crouton-auth/server/utils/team', () => ({
  getTeamById: vi.fn(),
  getTeamBySlug: vi.fn(async () => null),
  canEditPages: vi.fn(),
  getUserTeamsDirect: vi.fn()
}))

describe('coreSettingsDeps site parts (real wiring)', () => {
  beforeEach(() => {
    real.rows.clear()
    real.ops.length = 0
    vi.stubGlobal('useEvent', () => ({}))
  })
  afterEach(() => vi.unstubAllGlobals())

  // covers: T2
  it('a team without a teamSettings row gets one inserted with siteSettings; with a row it is updated', async () => {
    const { coreSettingsDeps } = await import('../server/mcp-pages/lib/core-settings-deps')
    const deps = coreSettingsDeps()
    expect(await deps.readSiteSettings('team_A')).toBeNull()
    await deps.writeSiteSettings('team_A', { contactEmail: 'hi@x.be' })
    expect(real.ops).toEqual([{ op: 'insert', values: { teamId: 'team_A', siteSettings: { contactEmail: 'hi@x.be' } } }])
    await deps.writeSiteSettings('team_A', { contactEmail: 'yo@x.be' })
    expect(real.ops[1]!.op).toBe('update')
    expect(real.ops[1]!.values).toMatchObject({ siteSettings: { contactEmail: 'yo@x.be' } })
    expect(real.ops[1]!.values.updatedAt).toBeInstanceOf(Date)
    expect(await deps.readSiteSettings('team_A')).toEqual({ contactEmail: 'yo@x.be' })
  })
})
