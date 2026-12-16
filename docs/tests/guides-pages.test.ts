import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #5314 (section 10 of #3168, part 1): the five dropped Guides pages are deleted, the Guides index
// links exactly the four kept pages, and the pages that received their true parts stay short and
// name nothing the code doesn't have.

const contentDir = fileURLToPath(new URL('../content', import.meta.url))
const guidesDir = join(contentDir, '10.guides')

const DELETED = ['3.best-practices.md', '4.pagination.md', '5.asset-management.md', '6.future-roadmap.md',
  '8.custom-cardmini.md']
const CAPS: Record<string, number> = {
  '2.fundamentals/4.data-operations.md': 1000,
  '4.patterns/1.relations.md': 800,
  '5.customization/3.custom-components.md': 610,
  '6.features/7.assets.md': 520
}
const BANNED = ['getPaginated', 'query.limit', '?limit=', 'limit: pageSize', 'sortDirection', 'nextCursor',
  'useCollectionQuery<', '/CardMini.vue', '{Collection}CardMini', '<CardMini', 'UsersCardMini.vue',
  'layers/core/collections/assets', '/api/teams/[id]/assets', 'nuxt-crouton-assets', 'MultiAssetPicker',
  'db.query.', 'useProducts', 'optimistic: true']

/** Markdown without fenced code blocks (same count as reference-pages.test.ts). */
function prose(md: string): string {
  const out: string[] = []
  let fence: string | null = null
  for (const line of md.split('\n')) {
    const m = line.match(/^[ \t]*(`{3,})/)
    if (fence) {
      if (m && m[1] === fence && !line.trim().slice(fence.length)) fence = null
      continue
    }
    if (m) { fence = m[1]!; continue }
    out.push(line)
  }
  return out.join('\n')
}

// covers: T1
describe('Guides pages (#5314)', () => {
  for (const file of DELETED) {
    it(`${file} is deleted`, () => {
      expect(existsSync(join(guidesDir, file))).toBe(false)
    })
  }

  it('index.md links exactly deployment, migration, rollback and troubleshooting under /guides', () => {
    const index = readFileSync(join(guidesDir, 'index.md'), 'utf8')
    const linked = [...index.matchAll(/(?<![\w-])\/guides\/([a-z0-9-]+)/g)].map(m => m[1])
    expect([...new Set(linked)].sort()).toEqual(['deployment', 'migration', 'rollback', 'troubleshooting'])
  })

  for (const [file, cap] of Object.entries(CAPS)) {
    it(`${file} is at most ${cap} words of prose and names nothing banned`, () => {
      const md = readFileSync(join(contentDir, file), 'utf8')
      const words = prose(md).split(/\s+/).filter(Boolean).length
      expect(words).toBeLessThanOrEqual(cap)
      for (const name of BANNED) expect(md, name).not.toContain(name)
    })
  }
})
