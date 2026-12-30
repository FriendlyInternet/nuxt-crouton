import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every signed-in screen gets the bottom bar (#5961): each page under app/pages/ (subfolders included),
// except signin.vue and auth/, must declare `layout: 'with-bar'` in its definePageMeta. The checked set
// is pinned, so a new page fails here until it declares the layout or is added to the set.

const pagesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../app/pages')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.vue') ? [join(dir, e.name)] : [])
}

const checked = walk(pagesDir)
  .map(f => relative(pagesDir, f).split('\\').join('/'))
  .filter(f => f !== 'signin.vue' && !f.startsWith('auth/'))
  .sort()

describe('every signed-in page declares the with-bar layout', () => {
  it('checks exactly the five signed-in pages', () => {
    expect(checked).toEqual(['apps.vue', 'connections.vue', 'inbox.vue', 'index.vue', 'more.vue'])
  })

  it.each(checked)('%s declares layout: \'with-bar\'', (file) => {
    const meta = readFileSync(join(pagesDir, file), 'utf8').match(/definePageMeta\(\{[^)]*\}\)/)?.[0] ?? ''
    expect(meta, `${file}: definePageMeta has no layout: 'with-bar'`).toMatch(/layout:\s*'with-bar'/)
  })
})
