// @vitest-environment happy-dom
/**
 * #5651 — every heading of a page is complete in the server's HTML.
 *
 * Compiles the REAL `BlockContent.vue` twice (server mode and browser mode) into cached
 * modules, as collection-block-server-load.test.ts does, so vitest.config.ts stays untouched.
 * Vue's server compile drops `v-html` on a dynamic `<component>`, which left every heading
 * empty in the server HTML. Only Nuxt's auto-imports are stubbed on globalThis; the HTML
 * sanitiser is the real one from crouton-editor.
 */
import { describe, it, expect, vi } from 'vitest'
import { computed, ref, onMounted, createSSRApp, createApp, h, nextTick } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from 'vue/compiler-sfc'
import { sanitizeHtml, inlineContentToHtml } from '@fyit/crouton-editor/app/utils/sanitize-html'

const g = globalThis as any
g.computed = computed
g.ref = ref
g.onMounted = onMounted
g.useCroutonBlocks = () => ({ getBlock: () => undefined })
g.useT = () => ({ t: (k: string) => k })
g.useRoute = () => ({ path: '/test1/en/library/articles/forest-walks' })
g.useSession = () => { throw new Error('no auth') }
g.useTeam = () => { throw new Error('no auth') }
g.useCan = () => { throw new Error('no auth') }
g.sanitizeHtml = sanitizeHtml
g.inlineContentToHtml = inlineContentToHtml

// vitest.config.ts stubs every .vue outside its MOUNTED_VUE list, so compile the real
// BlockContent.vue here (script + inline template) into a cached .ts module and import that.
async function loadRealSfc(rel: string, mode: 'server' | 'browser') {
  const here = dirname(fileURLToPath(import.meta.url))
  const file = resolve(here, rel)
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: file })
  const { content } = compileScript(descriptor, {
    id: 'block-content-5651',
    inlineTemplate: true,
    ...(mode === 'server' ? { templateOptions: { ssr: true, ssrCssVars: [] } } : {})
  })
  // relative imports point back at the source folder; .vue ones stay stubbed by the config
  const code = content.replace(/from '(\.{1,2}\/[^']+)'/g, (_m, p: string) => `from '${resolve(dirname(file), p)}'`)
  const out = resolve(here, `../node_modules/.cache/sfc-5651/BlockContent.${mode}.ts`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, code)
  return (await import(/* @vite-ignore */ out)).default
}

const BlockContentSsr = await loadRealSfc('../app/components/BlockContent.vue', 'server')
const BlockContentBrowser = await loadRealSfc('../app/components/BlockContent.vue', 'browser')

const text = (t: string, marks?: unknown[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) })
const heading = (level: number, content: unknown[]) => ({ type: 'heading', attrs: { level }, content })
const doc = (content: unknown[]) => ({ type: 'doc', content })

const richHeading = heading(2, [
  text('Before '),
  text('you', [{ type: 'bold' }]),
  text(' go', [{ type: 'link', attrs: { href: 'https://example.com' } }]),
  text('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
  text('<img src=x onerror=alert(1)>')
])
const richDoc = doc([richHeading])
const expectedRichHtml = sanitizeHtml(inlineContentToHtml(richHeading.content))

async function serverHtml(content: unknown) {
  return renderToString(createSSRApp(h(BlockContentSsr, { content })))
}

describe('BlockContent server HTML (#5651)', () => {
  it('T1 — headings 1–6 carry their text in the server HTML', async () => {
    const html = await serverHtml(doc([1, 2, 3, 4, 5, 6].map(n => heading(n, [text(`Level ${n}`)]))))
    for (const n of [1, 2, 3, 4, 5, 6]) {
      expect(html).toMatch(new RegExp(`<h${n}[^>]*>Level ${n}</h${n}>`))
    }
  })

  it('T2 — a heading keeps bold and safe links and stays sanitised', async () => {
    const html = await serverHtml(richDoc)
    expect(html).toContain('<strong>you</strong>')
    expect(html).toContain('<a href="https://example.com"')
    expect(html).not.toContain('javascript:')
    expect(html).not.toContain('<img')
  })

  it('T3 — hydration leaves the heading as the server sent it; browser render matches', async () => {
    const html = await serverHtml(richDoc)
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)
    const before = container.querySelector('h2')?.innerHTML

    const messages: string[] = []
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      messages.push(args.map(String).join(' '))
    })
    try {
      const app = createSSRApp(h(BlockContentBrowser, { content: richDoc }))
      app.config.warnHandler = (msg) => { messages.push(msg) }
      app.mount(container)
      await nextTick()
    } finally {
      warnSpy.mockRestore()
    }
    const after = container.querySelector('h2')?.innerHTML

    expect(before).toBe(expectedRichHtml)
    expect(after).toBe(before)
    expect(messages.filter(m => m.includes('Hydration'))).toEqual([])

    const fresh = document.createElement('div')
    createApp(h(BlockContentBrowser, { content: richDoc })).mount(fresh)
    await nextTick()
    expect(fresh.querySelector('h2')?.innerHTML).toBe(expectedRichHtml)
  })
})
