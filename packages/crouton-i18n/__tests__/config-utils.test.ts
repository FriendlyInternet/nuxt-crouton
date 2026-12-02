import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCroutonLocales, getLayerLocales } from '../config-utils'

describe('getLayerLocales', () => {
  const dirs: string[] = []

  function makeDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'crouton-i18n-locales-'))
    dirs.push(dir)
    const langDir = join(dir, 'layer-locales')
    mkdirSync(langDir)
    writeFileSync(join(langDir, 'en.json'), '{}')
    writeFileSync(join(langDir, 'fr.json'), '{}')
    vi.spyOn(process, 'cwd').mockReturnValue(dir)
    return langDir
  }

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  // covers: T1
  it('declares languages the layer has no texts file for with files: []', () => {
    const langDir = makeDir()
    writeFileSync(join(langDir, '..', 'crouton.config.js'), `export default { locales: ['en', 'fr', 'es', 'it'] }\n`)

    expect(getLayerLocales(langDir)).toEqual([
      { code: 'en', name: 'English', language: 'en', file: 'en.json' },
      { code: 'fr', name: 'Français', language: 'fr', file: 'fr.json' },
      { code: 'es', name: 'Español', language: 'es', files: [] },
      { code: 'it', name: 'Italiano', language: 'it', files: [] },
    ])
  })

  // covers: T2
  it('uses the default en/nl/fr set when there is no crouton.config.js', () => {
    const langDir = makeDir()

    expect(getLayerLocales(langDir)).toEqual([
      { code: 'en', name: 'English', language: 'en', file: 'en.json' },
      { code: 'nl', name: 'Nederlands', language: 'nl', files: [] },
      { code: 'fr', name: 'Français', language: 'fr', file: 'fr.json' },
    ])
  })
})

// #4417 — `<html lang>` and `og:locale` come from each locale's `language`
// (read by @nuxtjs/seo's site config); without it every page got the default.
describe('locale language', () => {
  const dirs: string[] = []

  function makeDir(config?: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'crouton-i18n-language-'))
    dirs.push(dir)
    const langDir = join(dir, 'layer-locales')
    mkdirSync(langDir)
    writeFileSync(join(langDir, 'nl.json'), '{}')
    if (config) writeFileSync(join(dir, 'crouton.config.js'), config)
    vi.spyOn(process, 'cwd').mockReturnValue(dir)
    return langDir
  }

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  // covers: T1
  it('defaults language to the code for the default set', () => {
    makeDir()
    expect(getCroutonLocales().map(l => [l.code, l.language])).toEqual([['en', 'en'], ['nl', 'nl'], ['fr', 'fr']])
  })

  // covers: T1
  it('defaults language to the code for string and object entries', () => {
    makeDir(`export default { locales: ['fr', { code: 'nl' }] }\n`)
    expect(getCroutonLocales().map(l => [l.code, l.language])).toEqual([['fr', 'fr'], ['nl', 'nl']])
  })

  // covers: T1
  it('keeps a region-specific language from crouton.config.js in both layer shapes', () => {
    const langDir = makeDir(`export default { locales: [{ code: 'nl', language: 'nl-BE' }, { code: 'fr', language: 'fr-BE' }] }\n`)
    expect(getCroutonLocales().map(l => l.language)).toEqual(['nl-BE', 'fr-BE'])
    expect(getLayerLocales(langDir)).toEqual([
      { code: 'nl', name: 'Nederlands', language: 'nl-BE', file: 'nl.json' },
      { code: 'fr', name: 'Français', language: 'fr-BE', files: [] },
    ])
  })
})
