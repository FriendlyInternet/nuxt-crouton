import { existsSync, readdirSync, readFileSync } from 'node:fs'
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

// #5326 (section 10 of #3168, part 2): the troubleshooting page is rewritten from the code — short,
// none of the old page's false fixes, and every deep link into it lands on a heading.
const TROUBLESHOOTING_BANNED = ['useMetadata', 'Duplicate key', 'Duplicate Key', 'send is not a function',
  'refreshNuxtData((key)', 'collection:shopProducts:{', 'useCollectionQuery<', '~/layers/shop/types',
  '/admin/[team]/collections', '/admin/myteam/collections', '/dashboard/[team]', '/admin/[team]/members',
  'TODO: Add your fields here', 'components/Slot.vue', '.limit(limit)', 'limit = 50', 'node_modules/@fyit/**',
  'optimizeDeps', 'Query Locale Binding', '@fyit/crouton-i18n` is included']

const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-')

// covers: T1
describe('Troubleshooting (#5326)', () => {
  const page = readFileSync(join(guidesDir, '1.troubleshooting.md'), 'utf8')

  it('is at most 650 words of prose and names nothing banned', () => {
    const words = prose(page).split(/\s+/).filter(Boolean).length
    expect(words).toBeLessThanOrEqual(650)
    for (const name of TROUBLESHOOTING_BANNED) expect(page, name).not.toContain(name)
  })

  it('every /guides/troubleshooting#<id> link in docs/content matches a heading of the page', () => {
    const ids = new Set(prose(page).split('\n')
      .map(l => l.match(/^#{2,3}\s+(.+?)\s*$/)?.[1])
      .filter((h): h is string => !!h)
      .map(slug))
    const files = (readdirSync(contentDir, { recursive: true }) as string[]).filter(f => f.endsWith('.md'))
    const links: string[] = []
    for (const file of files) {
      const md = readFileSync(join(contentDir, file), 'utf8')
      for (const m of md.matchAll(/\/guides\/troubleshooting#([\w-]+)/g)) links.push(`${file}#${m[1]}`)
    }
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(ids, link).toContain(link.split('#')[1])
  })
})

// #5332 (section 10 of #3168, part 3): upgrading, rollback, deployment and the index are rewritten
// from the code — short, and none of the old pages' false steps.
const MIGRATION_BANNED = ['useTeamUtility', 'send(', 'v1.x', 'v2.0', 'alias replaced', 'useCollections()',
  'layers.backup', '@submit="send']
const ROLLBACK_BANNED = ['rollback-interactive', 'Proceed? (y/n)', 'Continue? (y/n)',
  'Database data (only schema definitions)', '--fields-file', 'Config entries (nuxt.config.ts)',
  'Permission denied', 'Config entry not found', '(5 files)']
const DEPLOYMENT_BANNED = ['Turso', 'PlanetScale', 'Netlify', "preset: 'vercel'", 'PostgreSQL', 'passkeys: false',
  'Always run migrations before deploying', '`name`/`main`/`assets` are injected', 'GOOGLE_CLIENT_ID',
  'GITHUB_CLIENT_ID', '30s CPU limit', '~4MB', 'node .output/server/index.mjs']

const CAPS3: Record<string, number> = {
  '2.migration.md': 200,
  '7.rollback.md': 400,
  '9.deployment.md': 600,
  'index.md': 100
}
const BANNED3: Record<string, string[]> = {
  '2.migration.md': MIGRATION_BANNED,
  '7.rollback.md': ROLLBACK_BANNED,
  '9.deployment.md': DEPLOYMENT_BANNED,
  'index.md': []
}

// covers: T1
describe('Guides part 3 (#5332)', () => {
  for (const [file, cap] of Object.entries(CAPS3)) {
    it(`${file} is at most ${cap} words of prose and names nothing banned`, () => {
      const md = readFileSync(join(guidesDir, file), 'utf8')
      const words = prose(md).split(/\s+/).filter(Boolean).length
      expect(words).toBeLessThanOrEqual(cap)
      for (const name of BANNED3[file]!) expect(md, name).not.toContain(name)
    })
  }
})
