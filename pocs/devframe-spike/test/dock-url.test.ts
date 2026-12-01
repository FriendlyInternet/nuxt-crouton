// The DevTools dock opens the panel in an iframe. The owner saw GET /__crouton_df/
// return 404 while /__crouton_df/index.html returned 200 (PR #4530). These tests
// drive the REAL request handler (server/devframe/handler.ts) through Nitro's own
// h3 v1, in front of a REAL devframe instance serving a real client folder.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initDevframe } from 'devframe/initiate'
import { createCroutonDevframe } from '../server/devframe/definition'
import { state } from '../server/devframe/state'
import { DEVFRAME_BASE, DEVFRAME_ROUTES, DOCK_URL } from '../server/devframe/paths'

// Nitro bundles the handler against its own h3 (v1); a bare `h3` import from this
// folder resolves to the hoisted h3 v2, which has no toWebRequest.
const nitroRequire = createRequire(createRequire(import.meta.url).resolve('nitropack/package.json'))
const h3v1Path = pathToFileURL(nitroRequire.resolve('h3')).href
vi.mock('h3', async () => await import(/* @vite-ignore */ h3v1Path))

const PANEL = '<!doctype html><title>Crouton (Devframe)</title>'
let fetchApp: (req: Request) => Promise<Response>

beforeAll(async () => {
  const dist = mkdtempSync(join(tmpdir(), 'df-client-'))
  writeFileSync(join(dist, 'index.html'), PANEL)
  mkdirSync(join(dist, 'assets'))
  writeFileSync(join(dist, 'assets', 'main.js'), 'console.log(1)')
  state.instance = initDevframe(
    createCroutonDevframe({ fetchJson: async () => ({}), clientAssets: dist }),
    { base: DEVFRAME_BASE, auth: false, mcp: { path: 'mcp' }, distDir: dist }
  )
  const h3: any = await import('h3')
  const handler = (await import('../server/devframe/handler')).default
  const app = h3.createApp()
  const router = h3.createRouter()
  for (const route of DEVFRAME_ROUTES) router.use(route, handler)
  app.use(router)
  fetchApp = h3.toWebHandler(app)
})

afterAll(async () => {
  await state.instance?.close()
  state.instance = undefined
})

const get = (path: string) => fetchApp(new Request(`http://localhost:3000${path}`))

describe('dock URL serves the panel', () => {
  it('the dock points at a file URL under the devframe base', () => {
    expect(DOCK_URL).toBe('/__crouton_df/index.html')
  })

  for (const path of ['/__crouton_df/', '/__crouton_df', '/__crouton_df/index.html', '/__crouton_df/?t=1']) {
    it(`GET ${path} returns the panel HTML (200, no x-frame-options)`, async () => {
      const res = await get(path)
      expect(res.status).toBe(200)
      expect(res.headers.get('x-frame-options')).toBeNull()
      expect(await res.text()).toBe(PANEL)
    })
  }

  it('assets and __connection.json still resolve relative to the panel', async () => {
    expect(await (await get('/__crouton_df/assets/main.js')).text()).toBe('console.log(1)')
    const meta = await (await get('/__crouton_df/__connection.json')).json()
    expect(meta.mcp).toBeTruthy()
  })
})
