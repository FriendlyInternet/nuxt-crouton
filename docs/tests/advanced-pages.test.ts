import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #5285 (section 7 of #3168): the Advanced pages stay short and free of names the code doesn't
// have, the optimistic-updates page is gone, and the overview links exactly the four pages.

const advancedDir = fileURLToPath(new URL('../content/7.advanced', import.meta.url))

const PAGES = ['2.team-based-auth.md', '3.conditional-fields.md', '4.bulk-operations.md', '6.rate-limiting.md']
const SLUGS = ['team-based-auth', 'conditional-fields', 'bulk-operations', 'rate-limiting']
const BANNED = ['api/teams/[team]', 'auto-refetch', ':options=', 'option-attribute', 'v-model:selected',
  'items.value[index]', 'maxRequests', 'intervalSeconds']

/** Markdown without fenced code blocks (same count as features-pages.test.ts). */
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
describe('Advanced pages (#5285)', () => {
  for (const file of PAGES) {
    it(`${file} is at most 1,100 words of prose and names nothing banned`, () => {
      const md = readFileSync(join(advancedDir, file), 'utf8')
      const words = prose(md).split(/\s+/).filter(Boolean).length
      expect(words).toBeLessThanOrEqual(1100)
      for (const name of BANNED) expect(md, name).not.toContain(name)
    })
  }

  it('the optimistic-updates page is deleted', () => {
    expect(existsSync(join(advancedDir, '5.optimistic-updates.md'))).toBe(false)
  })

  it('index.md links exactly the four pages', () => {
    const index = readFileSync(join(advancedDir, 'index.md'), 'utf8')
    const linked = [...index.matchAll(/to="\/advanced\/([a-z0-9-]+)"/g)].map(m => m[1])
    expect(linked.sort()).toEqual([...SLUGS].sort())
  })
})
