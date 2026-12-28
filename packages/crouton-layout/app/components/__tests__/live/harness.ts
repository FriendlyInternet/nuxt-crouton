/**
 * Live splitter harness (#5627) — Vue + the REAL Nuxt UI `USplitter` (reka `SplitterGroup`)
 * running in real Chrome, mounted, then changed, then measured or dragged.
 *
 * Static HTML (`renderToString` + `page.setContent`) is always drawn fresh from
 * `defaultSize`, so it passes before a fix and cannot drag. This harness instead bundles a
 * small client entry with `vite.build` — `vue()` plus Nuxt UI's own plugin
 * (`@nuxt/ui/vite`, which resolves `#build/ui/*` and `#imports`) — and loads the JS into a
 * Chrome page (`playwright-core`, `channel: 'chrome'`). Utility CSS comes from the repo's
 * real Tailwind, compiled for the class names found in the bundle.
 *
 * No skip: a caller that cannot launch Chrome fails.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import type { Browser, Page } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
/** The package root (`packages/crouton-layout`). */
const pkgRoot = resolve(here, '../../../..')

/**
 * Bundle one entry file into a single ES module string. Callers pass
 * `new URL('./live/<name>.entry.ts', import.meta.url)`, so the entry is a real file reference.
 */
export async function buildEntry(entry: URL): Promise<{ js: string, css: string }> {
  const { build } = await import('vite')
  const { default: vue } = await import('@vitejs/plugin-vue')
  const { default: ui } = await import('@nuxt/ui/vite')
  const out = await build({
    configFile: false,
    root: pkgRoot,
    logLevel: 'error',
    mode: 'development',
    // `@vitejs/plugin-vue` and `@nuxt/ui/vite` are typed against different vite majors in this
    // workspace (7 vs 8); the plugins run fine, only their declared types disagree.
    plugins: [
      vue(),
      ui({ router: false, colorMode: false, autoImport: false, components: { dts: false } } as Parameters<typeof ui>[0])
    ] as never[],
    define: {
      'import.meta.client': 'true',
      'import.meta.server': 'false',
      'import.meta.dev': 'true'
    },
    build: {
      write: false,
      target: 'esnext',
      minify: false,
      modulePreload: false,
      emptyOutDir: false,
      rollupOptions: {
        input: fileURLToPath(entry),
        output: { inlineDynamicImports: true, format: 'es' }
      }
    }
  })
  const outputs = (Array.isArray(out) ? out : [out]) as { output: { type: string, fileName: string, code?: string, source?: string | Uint8Array }[] }[]
  const files = outputs.flatMap(o => o.output)
  const js = files.filter(f => f.type === 'chunk').map(f => f.code ?? '').join('\n')
  const css = await utilityCss(js)
  return { js, css }
}

/** The repo's real Tailwind, for every class-like token in the bundle. */
async function utilityCss(js: string): Promise<string> {
  const { compile } = await import('tailwindcss')
  const theme = readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8')
  // The package's own `--ui-layout-gap` (#5851), as the app loads it through `nuxt.config` `css`.
  const gap = readFileSync(resolve(here, '../../../assets/css/layout-gap.css'), 'utf8')
  const compiler = await compile(`${theme}\n${gap}\n@tailwind utilities;`)
  const tokens = new Set(js.match(/[\w:./%[\]()-]+/g) ?? [])
  // Tailwind's preflight box model, as every app has it: a padded `w-full` box stays its width (#5851).
  return `*,::before,::after{box-sizing:border-box}${compiler.build([...tokens])}`
}

/** A Chrome page with `#app` at the given size, running the bundle. Waits for `window.__t`. */
export async function openPage(browser: Browser, bundle: { js: string, css: string }, size = { width: 1400, height: 900 }): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: size.width + 40, height: size.height + 40 } })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(String(e)))
  await page.setContent(`<!doctype html><html><head><style>html,body{margin:0}${bundle.css}</style></head>`
    + `<body><div id="app" style="width:${size.width}px;height:${size.height}px"></div></body></html>`)
  await page.addScriptTag({ content: bundle.js, type: 'module' })
  try {
    await page.waitForFunction(() => !!(window as unknown as { __t?: unknown }).__t, null, { timeout: 15_000 })
  } catch (e) {
    throw new Error(`the live entry did not start: ${errors.join(' | ') || String(e)}`)
  }
  return page
}

/** The first splitter group under `sel`. */
const groupIn = (page: Page, sel: string) => page.locator(`${sel} [data-panel-group]`).first()

/**
 * Each `[data-panel]` size along the split axis, as a percent of all panels in the first
 * group under `sel` (so the handles between them don't count).
 */
export async function drawn(page: Page, sel = '#app'): Promise<number[]> {
  const group = groupIn(page, sel)
  if (!(await group.count())) return []
  return group.evaluate((g) => {
    const key = g.getAttribute('data-orientation') === 'vertical' ? 'height' : 'width'
    const sizes = Array.from(g.querySelectorAll(':scope > [data-panel]'), p => p.getBoundingClientRect()[key])
    const sum = sizes.reduce((a, b) => a + b, 0)
    return sizes.map(v => Math.round((v / sum) * 1000) / 10)
  })
}

/** The centre of handle `i` and the drag direction / length of its group, in page px. */
async function handleBox(page: Page, sel: string, i: number) {
  const group = groupIn(page, sel)
  const [g, h, orientation] = await Promise.all([
    group.boundingBox(),
    group.locator(':scope > [data-slot="handle"]').nth(i).boundingBox(),
    group.getAttribute('data-orientation')
  ])
  if (!g || !h) throw new Error(`no handle ${i}`)
  const vertical = orientation === 'vertical'
  return { x: h.x + h.width / 2, y: h.y + h.height / 2, len: vertical ? g.height : g.width, vertical }
}

/** Drag the `i`-th handle of the first group under `sel` by `dPct` percent of that group, in `steps` moves. */
export async function dragHandle(page: Page, i: number, dPct: number, { sel = '#app', steps = 1 } = {}): Promise<void> {
  const box = await handleBox(page, sel, i)
  const d = (box.len * dPct) / 100
  const [dx, dy] = box.vertical ? [0, d] : [d, 0]
  await page.mouse.move(box.x, box.y)
  await page.mouse.down()
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(box.x + (dx * k) / steps, box.y + (dy * k) / steps)
    await page.waitForTimeout(30)
  }
  await page.mouse.up()
}

/** Every entry within `tol` of the expected sizes. */
export function near(actual: readonly number[], expected: readonly number[], tol = 1): boolean {
  return actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]!) <= tol)
}
