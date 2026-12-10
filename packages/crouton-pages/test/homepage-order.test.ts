/**
 * #4649 (T4) — the home-page query breaks `order` ties by id, the same rule as the
 * Workspace list, so `fetchHomepage` (which spreads this into `.orderBy`) never picks an
 * arbitrary row when several root pages share order 0.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('drizzle-orm', () => ({
  asc: (column: unknown) => ({ dir: 'asc', column })
}))

const { homepageOrderBy } = await import('../server/utils/homepage-order')

describe('homepageOrderBy (T4)', () => {
  it('orders by order, then id, both ascending', () => {
    const table = { order: 'col:order', id: 'col:id' }
    expect(homepageOrderBy(table)).toEqual([
      { dir: 'asc', column: 'col:order' },
      { dir: 'asc', column: 'col:id' }
    ])
  })

  it('is what fetchHomepage orders by', async () => {
    const { readFileSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const src = readFileSync(resolve(__dirname, '../server/api/teams/[id]/pages/[...slug].get.ts'), 'utf8')
    expect(src).toContain('.orderBy(...homepageOrderBy(pagesSchema.pagesPages')
  })
})
