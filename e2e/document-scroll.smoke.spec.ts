/**
 * Document-scroll smoke (#4594). iOS Safari only runs content behind its bottom
 * bar (and shrinks the bar) when the PAGE itself scrolls. Nuxt UI's
 * UDashboardGroup is `fixed inset-0 overflow-hidden`, so below `lg` crouton-core
 * switches the admin layouts to page scrolling (`app/assets/css/admin-doc-scroll.css`):
 * the group goes `static`, the inner scrollers stop clipping, and the top bar
 * (panel navbar, or a `data-crouton-sticky-top` row) sticks to the top.
 *
 *   T1 — collection list at 390×844 scrolls the page, CollectionViewer's header
 *        row stays at the top, the last row ends at/above the user pill; the
 *        layout builder (opted out with `data-crouton-fill`) keeps the fixed
 *        group; at 1280×844 the group stays fixed and the page does not scroll.
 *   T2 — Team › Uiterlijk scrolls the page with the TabsPanel navbar pinned.
 *   T7 — a change there puts Save in the user pill's slide-out, fully on screen;
 *        saving shows the saved message and removes it (#4612).
 *
 * Headless Chromium has no Safari toolbar: this measures the page-scroll
 * geometry Safari needs, not the bar itself (that is a manual iPhone check).
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { collectionUrl, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 844 }

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

function headers(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

async function teamId(page: Page, base: string, slug: string): Promise<string> {
  const res = await page.request.get(`${base}/api/auth/organization/list`, { headers: headers(base) })
  const orgs = res.ok() ? await res.json().catch(() => []) : []
  const id = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(id, `team id for slug ${slug}`).toBeTruthy()
  return id
}

/** Top of the fixed user pill (`fixed left-3 bottom-…`). */
async function pillTop(page: Page): Promise<number> {
  const top = await page.evaluate(() => {
    const el = [...document.querySelectorAll<HTMLElement>('[class*="left-3"][class*="bottom-"]')]
      .find(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientRect().height > 0)
    return el ? el.getBoundingClientRect().top : null
  })
  expect(top, 'the floating user pill is on the page').not.toBeNull()
  return top as number
}

/** Make the fixture team the session's active team, and check it took (see pill-space spec). */
async function activateFixtureTeam(page: Page, base: string): Promise<void> {
  const id = await teamId(page, base, teamSlug())
  const res = await page.request.post(`${base}/api/auth/organization/set-active`, { headers: headers(base), data: { organizationId: id } })
  expect(res.ok(), `set-active failed: ${res.status()}`).toBeTruthy()
  const session = await (await page.request.get(`${base}/api/auth/get-session`, { headers: headers(base) })).json().catch(() => null)
  expect(session?.session?.activeOrganizationId, 'fixture team is the active team').toBe(id)
}

/**
 * Re-auth, make the fixture team active (auth.smoke's "create a second team"
 * leaves another team active, and Uiterlijk then hard-loads as "Access
 * Restricted" — #4601), refuse the login page loudly, then wait for the admin
 * layout's pill (see pill-space spec).
 */
async function openAdminPage(page: Page, base: string, url: string): Promise<void> {
  await ensureAuthed(page, base)
  await activateFixtureTeam(page, base)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
  await expect(page.getByRole('dialog', { name: 'Welcome back!' }), `landed on the login page at ${url}`).toBeHidden({ timeout: 5000 })
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('[class*="left-3"][class*="bottom-"]')]
    .some(e => getComputedStyle(e).position === 'fixed' && e.getBoundingClientR