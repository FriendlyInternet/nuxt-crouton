import { describe, expect, it } from 'vitest'
import { scaffoldApp } from '../../lib/scaffold-app.ts'
import { resolveToolkitSetup, toolkitAuthInputs } from '../../../crouton-mcp-toolkit/lib/pages-handler.ts'

// #5770 — `crouton init --site` inside this repo also writes Claude's page tools
// (as kdm has them by hand, #4488/#4493): crouton-collab + crouton-mcp-toolkit,
// `croutonMcpToolkit` with sign-in (`croutonAuth.mcpOAuth`), the live-sync fetch
// flag and the deploy smoke reads. Outside the repo nothing changes
// (init-standalone-registry.test.ts guards that).
type F = Array<{ path: string, content: string }>
const find = (files: F, p: string) => files.find(f => f.path === p)?.content ?? ''

const SMOKE_READS = [
  { path: '/mcp', expectStatus: 401 },
  { path: '/mcp/pages', expectStatus: 404 },
  { path: '/.well-known/oauth-authorization-server' },
  { path: '/.well-known/oauth-protected-resource' },
  { path: '/api/auth/oauth2/get-consents' },
  { path: '/api/collab/token?teamId={teamId}&room={teamId}:pagesPages:smoke', expectIncludes: 'token' }
]

const site = (extra: Record<string, unknown> = {}) =>
  scaffoldApp('demo-site', { site: true, dryRun: true, outDir: 'pocs/demo-site', domain: 'pmcp.dev', ...extra })

// Evaluate the generated nuxt.config.ts: drop the imports/cfStubs lines before
// `export default`, then run the object with defineNuxtConfig = identity.
function evalNuxtConfig(src: string): Record<string, any> {
  const body = src.slice(src.indexOf('export default'))
    .replace('export default defineNuxtConfig(', 'return defineNuxtConfig(')
  return new Function('defineNuxtConfig', 'cfStubs', 'resolve', body)((c: unknown) => c, '/stubs', (...p: string[]) => p.join('/'))
}

const count = (list: string[], name: string) => list.filter(x => x === name).length

describe('scaffoldApp --site inside the repo: Claude\'s page tools (#5770)', () => {
  // covers: T1
  it('lists crouton-collab and crouton-mcp-toolkit once each in extends, package.json and layerPackages', async () => {
    for (const extra of [{}, { features: ['collab', 'mcp-toolkit'] }]) {
      const { files } = await site(extra)
      const cfg = evalNuxtConfig(find(files, 'nuxt.config.ts'))
      const pkg = JSON.parse(find(files, 'package.json'))
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
      const layers = JSON.parse(find(files, 'deploy.config.json')).layerPackages.split(' ')
      for (const name of ['@fyit/crouton-collab', '@fyit/crouton-mcp-toolkit']) {
        expect(count(cfg.extends, name)).toBe(1)
        expect(count(deps, name)).toBe(1)
        expect(count(layers, name)).toBe(1)
      }
    }
  })

  // covers: T2
  it('writes croutonMcpToolkit at the top level and mcpOAuth inside croutonAuth, and still parses', async () => {
    const { files } = await site()
    const cfg = evalNuxtConfig(find(files, 'nuxt.config.ts'))
    expect(cfg.croutonMcpToolkit).toEqual({ enabled: true, genericTools: false, pages: true })
    expect(cfg.croutonAuth.mcpOAuth).toBe(true)
    expect(cfg.croutonAuth.teams.defaultTeamSlug).toBe('test1')
  })

  // covers: T3
  it('adds global_fetch_strictly_public to wrangler compatibility_flags', async () => {
    const { files } = await site()
    const line = find(files, 'wrangler.jsonc').match(/"compatibility_flags":\s*(\[[^\]]*\])/)
    expect(line).not.toBeNull()
    expect(JSON.parse(line![1]!)).toEqual(['nodejs_compat', 'global_fetch_strictly_public'])
  })

  // covers: T4
  it('writes collab: true and the six smoke reads in deploy.config.json', async () => {
    const { files } = await site()
    const config = JSON.parse(find(files, 'deploy.config.json'))
    expect(config.collab).toBe(true)
    expect(config.smoke.reads).toEqual(SMOKE_READS)
    expect(config.stagingUrl).toBe('https://demo-site.pmcp.dev')
  })

  // covers: T6
  it('the toolkit serves page tools at /mcp from exactly these settings', async () => {
    const { files } = await site()
    const cfg = evalNuxtConfig(find(files, 'nuxt.config.ts'))
    const { mcpOAuth, mcpScopes } = toolkitAuthInputs(cfg.croutonAuth)
    const plan = resolveToolkitSetup(cfg.croutonMcpToolkit, false, () => cfg.extends, mcpOAuth, mcpScopes)
    expect(plan.pagesAtRoot).toBe(true)
    expect(plan.genericTools).toBe(false)
    expect(plan.warnings).toEqual([])

    delete cfg.croutonAuth.mcpOAuth
    const noSignIn = toolkitAuthInputs(cfg.croutonAuth)
    expect(resolveToolkitSetup(cfg.croutonMcpToolkit, false, () => cfg.extends, noSignIn.mcpOAuth, noSignIn.mcpScopes).pagesAtRoot).toBe(false)
  })
})
