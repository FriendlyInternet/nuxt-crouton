import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// covers: T2
// #5219 (section 6 of #3168, part 1): the Features overview links every feature page, every
// /features/<slug>#anchor in the docs lands on a heading, and the four rewritten pages stay short
// and free of names the packages don't have.

const contentRoot = fileURLToPath(new URL('../content', import.meta.url))
const featuresDir = join(contentRoot, '6.features')

const SLUGS = ['internationalization', 'rich-text', 'assets', 'events', 'maps', 'devtools', 'flow', 'ai',
  'admin', 'export', 'collaboration', 'email', 'pages', 'bookings', 'sales']
const REWRITTEN = ['1.internationalization.md', '6.rich-text.md', '7.assets.md', '10.maps.md',
  // #5234 (part 2): events, export, collaboration, email
  '9.events.md', '15.export.md', '16.collaboration.md', '17.email.md']
const BANNED = ['seed-translations', 'useI18n(', 'useCroutonAssets(',
  // #5234: the email templates are plain Vue SFCs; the collab binding is set by the deploy;
  // record-activity is not in crouton-events' exports
  'Vue Email', 'COLLAB_ROOMS', 'server/utils/record-activity']
/** A bare EMAIL_FROM (the real env var is NUXT_EMAIL_FROM). */
const BANNED_PATTERNS = [/(?<!NUXT_)EMAIL_FROM/]

function markdownFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return markdownFiles(p)
    return p.endsWith('.md') ? [p] : []
  })
}

/** `1.internationalization.md` → `internationalization` (Nuxt Content drops the order prefix). */
const pageSlug = (file: string) => file.replace(/^\d+\./, '').replace(/\.md$/, '')

function featureFile(slug: string): string | undefined {
  return readdirSync(featuresDir).find(f => pageSlug(f) === slug)
}

/** Heading text → anchor id: lowercased, inline markup dropped, other characters hyphenated. */
function headingId(text: string): string {
  return text.toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Markdown without fenced code blocks (headings and words inside a fence don't count). */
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

function headingIds(md: string): Set<string> {
  return new Set([...prose(md).matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map(m => headingId(m[1]!)))
}

describe('Features pages (#5219)', () => {
  it('every slug names a real feature page', () => {
    for (const slug of SLUGS) expect(featureFile(slug), slug).toBeDefined()
  })

  it('index.md links all 15 feature pages', () => {
    const index = readFileSync(join(featuresDir, 'index.md'), 'utf8')
    const missing = SLUGS.filter(slug => !new RegExp(`\\]\\(/features/${slug}\\)`).test(index))
    expect(missing).toEqual([])
  })

  it('every /features/<slug>#anchor in the docs matches a heading of that page', () => {
    const broken: string[] = []
    for (const file of markdownFiles(contentRoot)) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/\/features\/([a-z0-9-]+)#([a-z0-9-]+)/g)) {
        const target = featureFile(m[1]!)
        const ok = target && headingIds(readFileSync(join(featuresDir, target), 'utf8')).has(m[2]!)
        if (!ok) broken.push(`${relative(contentRoot, file)}: ${m[0]}`)
      }
    }
    expect(broken).toEqual([])
  })

  // covers: T1
  for (const file of REWRITTEN) {
    it(`${file} is at most 1,100 words of prose and names nothing banned`, () => {
      const md = readFileSync(join(featuresDir, file), 'utf8')
      const words = prose(md).split(/\s+/).filter(Boolean).length
      expect(words).toBeLessThanOrEqual(1100)
      for (const name of BANNED) expect(md, name).not.toContain(name)
      for (const re of BANNED_PATTERNS) expect(md, String(re)).not.toMatch(re)
    })
  }
})
