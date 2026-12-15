// @vitest-environment node
/**
 * Site owner e-mail (#5192) — `CROUTON_OWNER_EMAIL`.
 *
 * - A1, A2, A6, A7 drive the REAL `signupGate` inside a real better-auth on the
 *   memory adapter (same harness as signup-gate.test.ts), through
 *   `auth.handler(new Request(...))` — the entry point the Nitro route uses.
 * - A3-A5 call the exported `addUserToDefaultOrg` (the function both the
 *   sign-up and the sign-in hooks call) against a raw-SQL fake, as
 *   default-team-session.test.ts does.
 * - P1 runs the real module `setup()` with the env set and checks the address
 *   never lands in runtime config (public or private).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { organization } from 'better-auth/plugins'

vi.mock('nitropack/runtime', () => ({
  useNitroApp: () => ({ hooks: { callHook: vi.fn().mockResolvedValue(undefined) } })
}))

vi.mock('@nuxt/kit', () => ({
  defineNuxtModule: (d: unknown) => d,
  addServerHandler: vi.fn(),
  addImportsDir: vi.fn(),
  addComponentsDir: vi.fn(),
  addServerPlugin: vi.fn(),
  addPlugin: vi.fn(),
  createResolver: () => ({ resolve: (p: string) => p })
}))

const BASE = 'http://localhost:3000'
type Db = Record<string, any[]>

async function loadAuth() {
  return await import('../../../server/lib/auth')
}

async function makeAuth() {
  const { signupGate } = await loadAuth()
  const db: Db = { user: [], session: [], account: [], verification: [], organization: [], member: [], invitation: [] }
  const auth = betterAuth({
    baseURL: BASE,
    secret: 'test-secret-test-secret-test-secret-1234',
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    plugins: [organization({ sendInvitationEmail: async () => {} })],
    databaseHooks: {
      user: { create: { before: signupGate({ signup: 'invite', teams: { defaultTeamSlug: 'test1' } }) as any } }
    }
  })
  return { auth, db }
}

async function signUp(auth: { handler: (r: Request) => Promise<Response> }, email: string) {
  const res = await auth.handler(new Request(`${BASE}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, password: 'password123', name: 'N' })
  }))
  let json: any = null
  try { json = await res.clone().json() } catch { /* not JSON */ }
  return { res, json }
}

// --- raw-SQL fake (copied from default-team-session.test.ts, plus "user") ---

type Member = { id: string, organizationId: string, userId: string, role: string }

/** A drizzle `sql` chunk that is query text (the rest are bound params). */
const isText = (chunk: any): boolean => Array.isArray(chunk?.value)
const chunkText = (chunk: any): string => (isText(chunk) ? chunk.value.join('') : '?')

/** Split a drizzle `sql` template into its text and its bound params. */
function flatten(query: any): { text: string, params: unknown[] } {
  const chunks: any[] = query.queryChunks
  const text = chunks.map(chunkText).join('')
  return { text: text.replace(/\s+/g, ' ').trim(), params: chunks.filter(c => !isText(c)) }
}

function fakeDb(users: Array<{ id: string, email: string }>) {
  const orgs = [{ id: 'org-1', name: 'Site', slug: 'test1' }]
  const members: Member[] = []
  const userQueries: unknown[] = []
  // First query text that matches answers it; anything else returns [].
  const answers: Array<[string, (params: unknown[]) => unknown[]]> = [
    ['FROM organization WHERE slug', p => orgs.filter(o => o.slug === p[0])],
    ['COUNT(*)', p => [{ count: members.filter(m => m.organizationId === p[0]).length }]],
    ['FROM "user"', (p) => {
      userQueries.push(p[0])
      return users.filter(u => u.id === p[0]).map(u => ({ email: u.email }))
    }],
    ['FROM member WHERE organizationId', p => members.filter(m => m.organizationId === p[0] && m.userId === p[1]).map(m => ({ id: m.id }))]
  ]
  const db = {
    async all(query: unknown) {
      const { text, params } = flatten(query)
      const answer = answers.find(([needle]) => text.includes(needle))
      return answer ? answer[1](params) : []
    },
    async run(query: unknown) {
      const { text, params } = flatten(query)
      if (text.includes('INSERT INTO member')) {
        const [id, organizationId, userId, role] = params as string[]
        members.push({ id: id!, organizationId: organizationId!, userId: userId!, role: role! })
      }
    }
  }
  return { db, members, userQueries }
}

const roleOf = (members: Member[], userId: string) => members.find(m => m.userId === userId)?.role

describe('CROUTON_OWNER_EMAIL (#5192)', () => {
  const saved = process.env.CROUTON_OWNER_EMAIL

  beforeEach(() => {
    vi.resetModules()
    delete process.env.CROUTON_OWNER_EMAIL
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.CROUTON_OWNER_EMAIL
    else process.env.CROUTON_OWNER_EMAIL = saved
    vi.restoreAllMocks()
  })

  // covers: T1
  it('A1: invite-only — the owner e-mail (any case) signs up without an invitation', async () => {
    process.env.CROUTON_OWNER_EMAIL = 'o@x.test'
    const { auth, db } = await makeAuth()
    const { res } = await signUp(auth, 'O@x.test')
    expect(res.status).toBe(200)
    expect(db.user.map(u => u.email)).toEqual(['o@x.test'])
  })

  // covers: T1
  it('A2: invite-only — a stranger is still refused with SIGNUP_INVITE_ONLY when an owner e-mail is set', async () => {
    process.env.CROUTON_OWNER_EMAIL = 'o@x.test'
    const { auth, db } = await makeAuth()
    const { res, json } = await signUp(auth, 's@x.test')
    expect(res.status).toBe(403)
    expect(json.code).toBe('SIGNUP_INVITE_ONLY')
    expect(db.user).toEqual([])
  })

  // covers: T1
  it('A3 + A4: with an owner e-mail, the first joiner is member and the owner e-mail (joining later) is owner', async () => {
    process.env.CROUTON_OWNER_EMAIL = 'O@X.test'
    const { addUserToDefaultOrg } = await loadAuth()
    const { db, members } = fakeDb([{ id: 'u-s', email: 's@x.test' }, { id: 'u-o', email: 'o@x.test' }])
    await addUserToDefaultOrg(db as never, 'u-s', 'test1')
    expect(roleOf(members, 'u-s')).toBe('member')
    await addUserToDefaultOrg(db as never, 'u-o', 'test1')
    expect(roleOf(members, 'u-o')).toBe('owner')
  })

  // covers: T1
  it('A5: no owner e-mail — first joiner is owner, second is member, and no user lookup is made', async () => {
    const { addUserToDefaultOrg } = await loadAuth()
    const { db, members, userQueries } = fakeDb([{ id: 'u-1', email: 'a@x.test' }, { id: 'u-2', email: 'b@x.test' }])
    await addUserToDefaultOrg(db as never, 'u-1', 'test1')
    await addUserToDefaultOrg(db as never, 'u-2', 'test1')
    expect(roleOf(members, 'u-1')).toBe('owner')
    expect(roleOf(members, 'u-2')).toBe('member')
    expect(userQueries).toEqual([])
  })

  // covers: T1
  it('A6: no owner e-mail, team without owner — refused, and the warning is logged exactly once over two refusals', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { auth, db } = await makeAuth()
    const first = await signUp(auth, 'a@x.test')
    const second = await signUp(auth, 'b@x.test')
    expect(first.res.status).toBe(403)
    expect(second.res.status).toBe(403)
    expect(db.user).toEqual([])
    const ours = warn.mock.calls.filter(c => String(c[0]).includes('CROUTON_OWNER_EMAIL is not set'))
    expect(ours).toHaveLength(1)
  })

  // covers: T1
  it('A7: the env var is read at run time — set only after the gate is built, the owner still gets in', async () => {
    const { auth, db } = await makeAuth()
    process.env.CROUTON_OWNER_EMAIL = 'o@x.test'
    const { res } = await signUp(auth, 'O@x.test')
    expect(res.status).toBe(200)
    expect(db.user.map(u => u.email)).toEqual(['o@x.test'])
  })

  // covers: T1
  it('P1: the module never copies the owner e-mail into runtime config', async () => {
    process.env.CROUTON_OWNER_EMAIL = 'secret-owner@x.test'
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const mod = (await import('../../../module')).default as any
    const nuxt = {
      options: {
        runtimeConfig: { public: {} },
        nitro: {},
        css: [] as string[],
        build: { transpile: [] as string[] }
      }
    }
    await mod.setup({ signup: 'invite', teams: { defaultTeamSlug: 'test1' } }, nuxt)
    expect(JSON.stringify(nuxt.options.runtimeConfig)).toContain('invite')
    expect(JSON.stringify(nuxt.options.runtimeConfig)).not.toContain('secret-owner')
  })
})
