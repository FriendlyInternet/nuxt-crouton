import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fillLayerLocaleLanguages } from '../config-utils'

// #5553 — a site's own layer declares `{ code, file }` without `language`, and
// @nuxtjs/i18n keeps that (first) entry per code, so `<html lang>` fell back to
// the default language. crouton-i18n now fills `language` into every layer's list.
describe('fillLayerLocaleLanguages', () => {
  const dirs: string[] = []

  /** A tmp project dir as `process.cwd()`, optionally with a crouton.config.js. */
  function useProject(config?: string): void {
    const dir = mkdtempSync(join(tmpdir(), 'crouton-i18n-layer-language-'))
    dirs.push(dir)
    if (config) writeFileSync(join(dir, 'crouton.config.js'), config)
    vi.spyOn(process, 'cwd').mockReturnValue(dir)
  }

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  // covers: T1
  it('fills language from the code on a generated { code, file } entry', () => {
    useProject()
    const layers = [{ config: { i18n: { locales: [{ code: 'fr', file: 'fr.json' }] } } }]

    fillLayerLocaleLanguages(layers)

    expect(layers[0].config.i18n.locales).toEqual([{ code: 'fr', file: 'fr.json', language: 'fr' }])
  })

  // covers: T2
  it('keeps a language the entry already sets', () => {
    useProject()
    const layers = [{ config: { i18n: { locales: [{ code: 'fr', file: 'fr.json', language: 'fr-BE' }] } } }]

    fillLayerLocaleLanguages(layers)

    expect(layers[0].config.i18n.locales).toEqual([{ code: 'fr', file: 'fr.json', language: 'fr-BE' }])
  })

  // covers: T3
  it('leaves strings, layers without i18n and other keys alone', () => {
    useProject()
    const layers: { config?: { i18n?: { locales?: unknown[] } } }[] = [
      {},
      { config: {} },
      { config: { i18n: {} } },
      { config: { i18n: { locales: ['en', { code: 'nl', name: 'NL', files: ['a.json', 'b.json'] }] } } },
    ]

    expect(() => fillLayerLocaleLanguages(layers)).not.toThrow()

    expect(layers[0]).toEqual({})
    expect(layers[1]).toEqual({ config: {} })
    expect(layers[2]).toEqual({ config: { i18n: {} } })
    expect(layers[3].config!.i18n!.locales).toEqual([
      'en',
      { code: 'nl', name: 'NL', files: ['a.json', 'b.json'], language: 'nl' },
    ])
  })

  // covers: T4
  it('takes the language crouton.config.js gives for that code', () => {
    useProject(`export default { locales: ['en', { code: 'nl', language: 'nl-BE' }] }\n`)
    const layers = [{ config: { i18n: { locales: [{ code: 'nl', file: 'nl.json' }] } } }]

    fillLayerLocaleLanguages(layers)

    expect(layers[0].config.i18n.locales).toEqual([{ code: 'nl', file: 'nl.json', language: 'nl-BE' }])
  })
})
