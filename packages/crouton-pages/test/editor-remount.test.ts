// @vitest-environment node
//
// The rule (#4906): when you switch pages in the site's edit drawer, the
// editor shows and saves only the page you switched to. The page editor's
// live room is fixed when it mounts (Workspace/Editor.vue), so every place
// that renders it must remount it per page with a `key` — on the editor tag
// itself, or on the wrapper tag that renders it.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const APP = fileURLToPath(new URL('../app', import.meta.url))

function vueFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? vueFiles(join(dir, e.name)) : e.name.endsWith('.vue') ? [join(dir, e.name)] : []
  )
}

// Only the <template> block counts, with HTML comments removed — the
// `@example` usage notes in the <script> doc comments are not real mounts.
function template(src: string): string {
  const start = src.indexOf('<template')
  const end = src.lastIndexOf('</template>')
  if (start === -1 || end === -1) return ''
  return src.slice(start, end).replace(/<!--[\s\S]*?-->/g, '')
}

// Each opening tag of `name` in the template. Attributes may span lines and
// hold `>` inside quotes (e.g. `@save="(i) => …"`), so quoted values are skipped whole.
// Nuxt's `Lazy` prefix mounts the same component, so `<LazyName` counts too (#4429).
function tags(src: string, name: string): string[] {
  return template(src).match(new RegExp(`<(?:Lazy)?${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g')) ?? []
}

const files = vueFiles(APP).map(path => ({ path: relative(APP, path), src: readFileSync(path, 'utf8') }))
const mounts = (name: string) => files.flatMap(f => tags(f.src, name).map(tag => ({ file: f.path, tag })))
const keyed = (tag: string) => /\s:key="[^"]+"/.test(tag)

describe('page editor remounts per page (#4906)', () => {
  // covers: T1
  it('the edit drawer keys its editor on the page id', () => {
    const src = readFileSync(join(APP, 'layouts/public.vue'), 'utf8')
    const drawer = tags(src, 'CroutonPagesInlineEditor')
    expect(drawer).toHaveLength(1)
    expect(drawer[0]).toMatch(/\s:key="[^"]*editingPageId[^"]*"/)
  })

  // covers: T2
  it('every mount of the page editor is keyed, itself or through its wrapper', () => {
    const editor = mounts('CroutonPagesWorkspaceEditor')
    // Both known mounts must be found, so a scan that matches nothing can't pass.
    expect(editor.map(m => m.file)).toEqual(expect.arrayContaining(['components/InlineEditor.vue', 'pages/admin/[team]/workspace.vue']))
    for (const m of editor) {
      if (keyed(m.tag)) continue
      // An unkeyed mount is only allowed inside InlineEditor, and only if
      // every place that renders InlineEditor keys it.
      expect(m.file, `${m.file} mounts CroutonPagesWorkspaceEditor without a :key`).toBe('components/InlineEditor.vue')
      const wrapper = mounts('CroutonPagesInlineEditor')
      expect(wrapper.length).toBeGreaterThan(0)
      for (const w of wrapper) expect(keyed(w.tag), `${w.file} mounts CroutonPagesInlineEditor without a :key`).toBe(true)
    }
  })
})
