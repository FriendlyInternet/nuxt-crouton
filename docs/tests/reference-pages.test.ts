import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// #5294 (section 9 of #3168): the Reference pages stay short and free of names the code doesn't
// have, the glossary is folded into the intro and deleted, and the intro links exactly the two pages.

const referenceDir = fileURLToPath(new URL('../content/9.reference', import.meta.url))

const CAPS: Record<string, number> = { '1.conventions.md': 900, '2.faq.md': 1000, 'index.md': 400 }
const BANNED = ['useMetadata', 'UUID', 'duplicate key', '[collectionId]', 'ProductInput', 'ProductsResponse',
  '/api/products', 'useCollectionQuery<', 'useCollectionMutation(\'products\')', 'components/custom/',
  'formData.', ':options=', 'NUXT_PUBLIC_I18N_DEFAULT_LOCALE', 'Production-ready']

/** Markdown without fenced code blocks (same count as advanced-pages.test.ts). */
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
describe('Reference pages (#5294)', () => {
  for (const [file, cap] of Object.entries(CAPS)) {
    it(`${file} is at most ${cap} words of prose and names nothing banned`, () => {
      const md = readFileSync(join(referenceDir, file), 'utf8')
      const words = prose(md).split(/\s+/).filter(Boolean).length
      expect(words).toBeLessThanOrEqual(cap)
      for (const name of BANNED) expect(md, name).not.toContain(name)
    })
  }

  it('the glossary page is deleted', () => {
    expect(existsSync(join(referenceDir, '3.glossary.md'))).toBe(false)
  })

  it('index.md links exactly conventions and faq under /reference', () => {
    const index = readFileSync(join(referenceDir, 'index.md'), 'utf8')
    // The lookbehind keeps /api-reference/… links (the term list has one) out of the count.
    const linked = [...index.matchAll(/(?<![\w-])\/reference\/([a-z0-9-]+)/g)].map(m => m[1])
    expect([...new Set(linked)].sort()).toEqual(['conventions', 'faq'])
  })
})
