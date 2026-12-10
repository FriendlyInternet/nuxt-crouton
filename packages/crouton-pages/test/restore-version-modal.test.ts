/**
 * #5070 — the « Restaurer cette version ? » confirm shows the kept copy rendered like the
 * « Aperçu » tab: RestoreVersionModal.vue hands the width-picking preview frame
 * `contentPreviewPage(<the copy's content>)`, for TipTap JSON and HTML content alike.
 *
 * The package's vitest config stubs every .vue file except the one it mounts on purpose, and
 * that quality-gate config is not changed for this ticket — so, like the "Editor.vue wiring"
 * cases in page-restore.test.ts, these read the SFC source for the wiring and call the real
 * `contentPreviewPage` the template binds. The frame itself is covered by preview-frame.test.ts.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { contentPreviewPage } from '../app/utils/preview-frame'

const src = readFileSync(resolve(__dirname, '../app/components/Editor/RestoreVersionModal.vue'), 'utf8')
const script = src.slice(0, src.indexOf('</script>'))
const template = src.slice(src.indexOf('<template>'))

/** The preview frame tag as written in the template */
const frameTag = template.match(/<CroutonPagesEditorPreviewFrame[^>]*\/>/)?.[0] ?? ''

const JSON_CONTENT = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bienvenue sur notre site' }] }] })
const HTML_CONTENT = '<h1>Welkom</h1><p>Dit is een demo-pagina…</p>'

describe('restore confirm renders the copy like the « Aperçu » tab (#5070)', () => {
  it('passes the copy\'s TipTap JSON content to the preview frame, in its language', () => {
    expect(frameTag, 'preview frame in RestoreVersionModal.vue').not.toBe('')
    expect(script).toMatch(/previewPage\s*=\s*computed\(\(\)\s*=>\s*contentPreviewPage\(props\.version\?\.content\)\)/)
    expect(frameTag).toMatch(/:page="previewPage"/)
    expect(frameTag).toMatch(/:locale="version\.locale"/)
    expect(contentPreviewPage(JSON_CONTENT)).toMatchObject({ content: JSON_CONTENT })
  })

  it('passes HTML content through as-is — no raw markup line', () => {
    expect(contentPreviewPage(HTML_CONTENT)).toMatchObject({ content: HTML_CONTENT })
    // The copy's content only reaches the page through the frame — never printed as text
    expect(template).not.toMatch(/\{\{\s*version\.content/)
    expect(template).not.toMatch(/versionPreviewText/)
  })

  it('the frame sits in a box that scrolls inside the confirm (50vh)', () => {
    const box = template.match(/<div[^>]*data-review="history-restore-preview"[^>]*>([\s\S]*?)<\/div>/)
    expect(box, 'preview box in RestoreVersionModal.vue').not.toBeNull()
    expect(box![0]).toMatch(/max-h-\[50vh\]/)
    expect(box![1]).toContain('<CroutonPagesEditorPreviewFrame')
  })

  it('no frame while loading or when the copy is gone', () => {
    const loading = template.indexOf('v-if="state === \'loading\'"')
    const message = template.indexOf('v-else-if="MESSAGE_KEYS[state]"')
    const ready = template.indexOf('v-else-if="version"')
    const frame = template.indexOf('<CroutonPagesEditorPreviewFrame')
    expect(loading).toBeGreaterThan(-1)
    expect(message).toBeGreaterThan(loading)
    expect(ready).toBeGreaterThan(message)
    // The frame only lives in the last branch, after loading and the gone/already-saved message
    expect(frame).toBeGreaterThan(ready)
    expect(script).toMatch(/'gone':\s*'pages\.editor\.restoreVersionGone'/)
  })
})
