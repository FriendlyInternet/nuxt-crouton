// @vitest-environment node
// T1 (#5951) — every app that extends crouton-collab (directly or through crouton-flow) turns
// viteEnvironmentApi off on the dev server only, so Yjs loads once; builds keep full Nuxt 5 mode.
// Loads each app's real resolved config with Nuxt's own loader (layers, $development/$production).
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { loadNuxtConfig } from 'nuxt/kit'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../..', import.meta.url))

// velo and status are not in Nuxt 5 mode yet, so the test forces it on them.
const apps: Array<{ cwd: string, forceV5: boolean }> = [
  { cwd: 'apps/kdm', forceV5: false },
  { cwd: 'pocs/gallery', forceV5: false },
  { cwd: 'apps/velo', forceV5: true },
  { cwd: 'pocs/status', forceV5: true }
]

const modes = [
  { dev: true, envName: 'development', label: 'dev server' },
  { dev: false, envName: 'production', label: 'build' }
]

const v5 = { future: { compatibilityVersion: 5 } }

const cases = apps.flatMap(({ cwd, forceV5 }) => modes.map(mode => ({
  name: `${cwd} (${mode.label}) resolves viteEnvironmentApi ${!mode.dev}`,
  cwd: join(root, cwd),
  envName: mode.envName,
  overrides: { dev: mode.dev, ...(forceV5 ? v5 : {}) },
  expected: !mode.dev
})))

// covers: T1
describe('crouton-collab — one Yjs on the dev server in Nuxt 5 mode (#5951)', () => {
  it.each(cases)('$name', async ({ cwd, envName, overrides, expected }) => {
    const config = await loadNuxtConfig({ cwd, envName, overrides } as Parameters<typeof loadNuxtConfig>[0])
    expect(config.future?.compatibilityVersion).toBe(5)
    expect(config.experimental?.viteEnvironmentApi).toBe(expected)
  }, 30_000)
})
