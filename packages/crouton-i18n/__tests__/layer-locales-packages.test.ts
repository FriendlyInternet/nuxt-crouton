// @vitest-environment node
/**
 * Rule (#4418): an app's languages are exactly the `locales` its
 * crouton.config.js declares (or en/nl/fr when it declares none), whichever
 * crouton packages it extends. This loads each package layer's real
 * nuxt.config.ts — the file Nuxt reads at startup — with the app's cwd pointing
 * at a temp dir, and checks the locale list that layer hands @nuxtjs/i18n.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const packagesDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')

const PACKAGES = [
  'crouton-assets',
  'crouton-bookings',
  'crouton-calendar',
  'crouton-catalog',
  'crouton-events',
  'crouton-flow',
  'crouton-three',
]

type LayerLocale = { code: string, name: string, language?: string, file?: string, files?: string[] }

const g = globalThis as unknown as Record<string, unknown>
let hadDefine = false
let previousDefine: unknown

beforeAll(() => {
  hadDefine = 'defineNuxtConfig' in g
  previousDefine = g.defineNuxtConfig
  g.defineNuxtConfig = (c: unknown) => c
})

afterAll(() => {
  if (hadDefine) g.defineNuxtConfig = previousDefine
  else delete g.defineNuxtConfig
})

const dirs: string[] = []

/** Point process.cwd() at a fresh app dir, optionally with a crouton.config.js. */
function appWith(locales?: string[]): void {
  const dir = mkdtempSync(join(tmpdir(), 'crouton-i18n-app-'))
  dirs.push(dir)
  if (locales) {
    writeFileSync(join(dir, 'crouton.config.js'), `export default { locales: ${JSON.stringify(locales)} }\n`)
  }
  vi.spyOn(process, 'cwd').mockReturnValue(dir)
}

/** Load a layer's nuxt.config.ts fresh (the locale call runs at module load). */
async function layerLocales(pkg: string): Promise<LayerLocale[]> {
  const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false })
  const cfg = await jiti.import<{ i18n?: { locales?: LayerLocale[] } }>(
    join(packagesDir, pkg, 'nuxt.config.ts'),
    { default: true },
  )
  return cfg.i18n?.locales ?? []
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('package layers declare exactly the app\'s locales', () => {
  // covers: T1
  it.each(PACKAGES)('%s adds only en,fr for an en/fr app', async (pkg) => {
    appWith(['en', 'fr'])
    const locales = await layerLocales(pkg)
    expect(locales.map(l => l.code)).toEqual(['en', 'fr'])
  })

  // covers: T2
  it.each(PACKAGES)('%s keeps the en,nl,fr default when the app declares none', async (pkg) => {
    appWith()
    const locales = await layerLocales(pkg)
    expect(locales.map(l => l.code)).toEqual(['en', 'nl', 'fr'])
    for (const l of locales) expect(l.file).toBe(`${l.code}.json`)
  })

  // covers: T3
  it.each(PACKAGES)('%s declares a language it ships no file for with files: []', async (pkg) => {
    appWith(['en', 'es'])
    const locales = await layerLocales(pkg)
    expect(locales).toEqual([
      { code: 'en', name: 'English', file: 'en.json', language: 'en' },
      { code: 'es', name: 'Español', files: [], language: 'es' },
    ])
  })
})
