import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_UI_COLORS_TEMPLATE, renderAppUiColors } from '../modules/app-ui-colors'

// Vitest only loads modules from inside the project, so the scratch files live
// in a throwaway folder next to this test and are removed afterwards.
const root = mkdtempSync(join(import.meta.dirname, '.tmp-app-ui-colors-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let n = 0
/** Write a file into a fresh scratch folder and return its path. */
function scratch(name: string, src: string) {
  const dir = join(root, String(n++))
  mkdirSync(dir)
  const file = join(dir, name)
  writeFileSync(file, src)
  return file
}

/** Write the rendered template to disk and import it like the built app would. */
function loadTemplate(src: string) {
  return import(/* @vite-ignore */ scratch(APP_UI_COLORS_TEMPLATE, src))
}

describe('renderAppUiColors (#6063)', () => {
  it('imports the root app.config and exports its ui.colors', async () => {
    const config = scratch('app.config.mjs', `export default { ui: { colors: { neutral: 'neutral', primary: 'sintlukas' } } }\n`)

    const src = renderAppUiColors(config)
    expect(src).toContain(`import appConfig from ${JSON.stringify(config)}`)

    const mod = await loadTemplate(src)
    expect(mod.appUiColors).toEqual({ neutral: 'neutral', primary: 'sintlukas' })
    expect(mod.default).toEqual({ neutral: 'neutral', primary: 'sintlukas' })
  })

  it('exports an empty object when the app.config sets no colours', async () => {
    const config = scratch('app.config.mjs', `export default { title: 'x' }\n`)
    const mod = await loadTemplate(renderAppUiColors(config))
    expect(mod.appUiColors).toEqual({})
  })

  it('exports an empty object when the app has no app.config', async () => {
    const src = renderAppUiColors(null)
    expect(src).not.toContain('import')
    const mod = await loadTemplate(src)
    expect(mod.appUiColors).toEqual({})
    expect(mod.default).toEqual({})
  })
})
