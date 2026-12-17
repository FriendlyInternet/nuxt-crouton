// @vitest-environment node
/**
 * OAuth client secrets never reach the browser config (#5457).
 *
 * - T1, T2, T5, T6 run the REAL module `setup()` (with `@nuxt/kit` mocked, as
 *   owner-email.test.ts P1 does) and inspect what it writes to runtime config.
 * - T4, T7 run the REAL `useServerAuth(event)` with `createAuth` spied, and
 *   check the config it builds the auth instance from.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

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

// useServerAuth throws on the default `db = undefined` mock.
vi.mock('hub:db', () => ({ db: {} }))

// `#imports` is imported explicitly by useServerAuth; the event-scoped read
// returns `runtimeCfg`, the event-less read returns `staleCfg`.
const cfg = vi.hoisted(() => ({
  runtimeCfg: {} as Record<string, any>,
  staleCfg: {} as Record<string, any>
}))
vi.mock('#imports', () => ({
  useRuntimeConfig: vi.fn((e?: unknown) => (e ? cfg.runtimeCfg : cfg.staleCfg)),
  useAppConfig: () => ({})
}))

vi.mock('../../../server/lib/auth', async (orig) => ({
  ...(await orig<typeof import('../../../server/lib/auth')>()),
  createAuth: vi.fn(() => ({})),
  isAuthInitialized: () => false,
  setAuthInstance: vi.fn()
}))

const SECRETS = ['s', 't']

function makeNuxt() {
  return {
    options: {
      runtimeConfig: { public: {} } as Record<string, any>,
      nitro: {},
      css: [] as string[],
      build: { transpile: [] as string[] }
    }
  }
}

async function runSetup(moduleConfig: Record<string, unknown>) {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const mod = (await import('../../../module')).default as any
  const nuxt = makeNuxt()
  await mod.setup(moduleConfig, nuxt)
  return nuxt.options.runtimeConfig
}

const twoProviders = {
  methods: {
    oauth: {
      github: { clientId: 'id', clientSecret: 's' },
      discord: { clientId: 'd', clientSecret: 't' }
    }
  }
}

/** Every `[path, key, value]` in an object tree. */
function walk(node: unknown, path = ''): Array<[string, string, unknown]> {
  if (!node || typeof node !== 'object') return []
  const out: Array<[string, string, unknown]> = []
  for (const [k, v] of Object.entries(node)) {
    out.push([`${path}.${k}`, k, v])
    out.push(...walk(v, `${path}.${k}`))
  }
  return out
}

describe('module setup — OAuth secrets stay server-only (#5457)', () => {
  it('T1: public crouton.auth names github and discord but holds no clientSecret', async () => {
    const rc = await runSetup(twoProviders)
    const oauth = rc.public.crouton.auth.methods.oauth
    expect(Object.keys(oauth)).toEqual(['github', 'discord'])
    expect(oauth.github).toEqual({})
    expect(oauth.discord).toEqual({})
    const json = JSON.stringify(rc.public)
    expect(json).not.toContain('clientSecret')
  })

  it('T2: server-only runtimeConfig.auth.oauth.github.clientSecret equals s', async () => {
    const rc = await runSetup(twoProviders)
    expect(rc.auth.oauth.github.clientSecret).toBe('s')
    expect(rc.auth.oauth.github.clientId).toBe('id')
    expect(rc.auth.oauth.discord.clientSecret).toBe('t')
  })

  it('T5: a deep scan of public crouton.auth finds no clientSecret key and no configured secret value', async () => {
    const rc = await runSetup(twoProviders)
    for (const [path, key, value] of walk(rc.public.crouton.auth, 'crouton.auth')) {
      expect(key, path).not.toBe('clientSecret')
      if (typeof value === 'string') expect(SECRETS, path).not.toContain(value)
    }
  })

  it('T6: an empty or missing build-time secret still writes clientSecret as an empty string', async () => {
    const rc = await runSetup({
      methods: { oauth: { github: { clientId: 'x', clientSecret: '' }, google: { clientId: 'g' } } }
    })
    expect(rc.auth.oauth.github).toHaveProperty('clientSecret', '')
    expect(rc.auth.oauth.google).toHaveProperty('clientSecret', '')
    expect(rc.auth.oauth.google.clientId).toBe('g')
  })

  it('does not add runtimeConfig.auth.oauth when no provider is configured', async () => {
    const rc = await runSetup({})
    expect(rc.auth.oauth).toBeUndefined()
    expect(rc.public.crouton.auth.methods.oauth).toBeUndefined()
  })
})

describe('useServerAuth — rebuilds the full OAuth config on the server (#5457)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function publicAuth() {
    return { signup: 'open', methods: { password: true, oauth: { github: {} } } }
  }

  async function createAuthArg() {
    const { useServerAuth } = await import('../../../server/utils/useServerAuth')
    const { createAuth } = await import('../../../server/lib/auth')
    useServerAuth({} as any)
    expect(createAuth).toHaveBeenCalledTimes(1)
    return (createAuth as any).mock.calls[0][0]
  }

  it('T4: merges the names-only public copy with the server copy so createAuth gets the secret', async () => {
    const both = {
      public: { crouton: { auth: publicAuth() } },
      auth: { secret: 'x'.repeat(32), baseUrl: 'http://localhost:3000', oauth: { github: { clientId: 'id', clientSecret: 's' } } }
    }
    cfg.runtimeCfg = both
    cfg.staleCfg = both
    const arg = await createAuthArg()
    expect(arg.config.methods.oauth.github.clientSecret).toBe('s')
    expect(arg.config.methods.oauth.github.clientId).toBe('id')
    // The (frozen in Nitro) public copy is left untouched
    expect(both.public.crouton.auth.methods.oauth.github).toEqual({})
  })

  it('T7: reads useRuntimeConfig(event), so a run-time secret reaches createAuth', async () => {
    const base = { secret: 'x'.repeat(32), baseUrl: 'http://localhost:3000' }
    cfg.staleCfg = {
      public: { crouton: { auth: publicAuth() } },
      auth: { ...base, oauth: { github: { clientId: 'id', clientSecret: '' } } }
    }
    cfg.runtimeCfg = {
      public: { crouton: { auth: publicAuth() } },
      auth: { ...base, oauth: { github: { clientId: 'id', clientSecret: 'runtime-s' } } }
    }
    const arg = await createAuthArg()
    expect(arg.config.methods.oauth.github.clientSecret).toBe('runtime-s')
  })
})
