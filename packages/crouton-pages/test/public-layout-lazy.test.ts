// @vitest-environment node
//
// The rule (#4429): a visitor of a public page never downloads the page editor
// (TipTap/ProseMirror) or the page tree. The public layout's edit drawer is closed
// for them, so it must mount both only through Nuxt's `Lazy` prefix — a plain tag
// makes them a static import of the layout chunk, which every visitor loads.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'

const LAYOUT = fileURLToPath(new URL('../app/layouts/public.vue', import.meta.url))

// Only the <template> block counts, with HTML comments removed.
function template(src: string): string {
  const start = src.indexOf('<template')
  const end = src.lastIndexOf('</template>')
  if (start === -1 || end === -1) return ''
  return src.slice(start, end).replace(/<!--[\s\S]*?-->/g, '')
}

// Each opening tag of exactly `name` in the template (quoted attribute values skipped whole).
function tags(src: string, name: string): string[] {
  return template(src).match(new RegExp(`<${name}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g')) ?? []
}

const src = readFileSync(LAYOUT, 'utf8')

describe('public layout loads editor code only when the drawer opens (#4429)', () => {
  for (const name of ['CroutonPagesInlineEditor', 'CroutonPagesWorkspaceSidebar']) {
    // covers: T2
    it(`mounts ${name} only as Lazy${name}`, () => {
      expect(tags(src, `Lazy${name}`).length, `no <Lazy${name}> in public.vue`).toBeGreaterThan(0)
      expect(tags(src, name), `public.vue mounts <${name}> eagerly`).toHaveLength(0)
    })
  }
})
