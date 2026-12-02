/**
 * Team pages request-loop smoke (#4720) — Team › Uitnodigingen and Team › Leden
 * must ask for their list once, not in a loop.
 *
 * The bug: both components watched the whole `currentTeam` object. Every
 * /organization/* call makes better-auth refetch the active org, which rebuilds
 * `currentTeam` (same id, new object), which fired the watch, which called the
 * endpoint again — dozens of requests a second and a loading line that never
 * stopped. Unit tests (packages/crouton-auth/tests/unit/components/Team*.test.ts)
 * pin the rule with a stand-in useTeam; this spec proves it against the real
 * better-auth client in a browser.
 *
 * Fixture-scoped: only runs on `with-sales` (the kassa-shaped fixture). The
 * pages come from crouton-admin, which crouton-core includes.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, surfaceUrl, TEAM_FILE } from './helpers'

const isSalesFixture = FIXTURE === 'with-sales'

// Cold `nuxt dev` compiles the admin route on first hit.
const FIRST_HIT = 180000
// How long to watch for repeat requests once the first one has gone out.
const WATCH_MS = 8000
const MAX_REQUESTS = 2

/**
 * Open `path`, wait for the first request to `endpoint`, then count how many
 * go out over the next WATCH_MS. A reload loop shows up as dozens.
 */
async function countListRequests(page: Page, base: string, slug: string, path: string, endpoint: string) {
  let count = 0
  page.on('request', (req) => {
    if (req.url().includes(endpoint)) count++
  })
  await page.goto(surfaceUrl(base, slug, path), { waitUntil: 'domcontentloaded' })
  await expect.poll(() => count, { timeout: FIRST_HIT }).toBeGreaterThan(0)
  await page.waitForTimeout(WATCH_MS)
  return count
}

// Registered only on the with-sales fixture; other fixtures don't define it.
if (isSalesFixture) test.describe('team pages request their list once (#4720)', () => {
  test('Team › Uitnodigingen asks for invitations at most twice in 8 s', async ({ page, baseURL }) => {
    test.setTimeout(FIRST_HIT + 60000)
    const base = baseURL || 'http://localhost:3000'
    const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
    await ensureAuthed(page, base)

    const n = await countListRequests(page, base, slug, '/admin/{team}/team/invitations', '/organization/list-invitations')
    expect(n, `list-invitations requests in ${WATCH_MS} ms`).toBeLessThanOrEqual(MAX_REQUESTS)
  })

  test('Team › Leden asks for members at most twice in 8 s', async ({ page, baseURL }) => {
    test.setTimeout(FIRST_HIT + 60000)
    const base = baseURL || 'http://localhost:3000'
    const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
    await ensureAuthed(page, base)

    const n = await countListRequests(page, base, slug, '/admin/{team}/team', '/organization/list-members')
    expect(n, `list-members requests in ${WATCH_MS} ms`).toBeLessThanOrEqual(MAX_REQUESTS)
  })
})
