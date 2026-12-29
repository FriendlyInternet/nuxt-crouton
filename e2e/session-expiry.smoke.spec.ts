/**
 * Session-expiry smoke (#5966) — when the login of someone signed in ends while a
 * page is open, the next call that answers 401 opens the login window over the
 * page, whichever way the call is written ($fetch or useFetch). After signing in
 * they are on the same page, what they typed is still there, and the page never
 * reloaded. A visitor who never signed in, and a signed-in person whose helper
 * token is refused, stay where they are.
 *
 * The login is ended the way an expiry looks to the server: the user's `session`
 * row is deleted and the cookies are left alone (team endpoints read the DB
 * directly, so the 401 is immediate).
 *
 * Isolation: every test runs in its own browser context with its own fresh user
 * and team, because the other specs share the saved session.
 *
 * Driven by the active fixture's manifest `sessionExpiry` block (omit it and
 * this file registers no tests).
 */
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  test, fixtureManifest, surfaceUrl, createTeam, setActiveTeam, activeTeamId,
  isAuthenticated, openDb, SIGN_IN_BUTTON, FIXTURE
} from './helpers'

const spec = fixtureManifest().sessionExpiry
const FIXTURE_DIR = join(__dirname, '..', 'fixtures', FIXTURE)
const EMPTY_STATE = { cookies: [], origins: [] }
const PASSWORD = 'TestPassword123!'
const KEPT = 'kept text'

interface Visitor {
  context: BrowserContext
  page: Page
  email: string
  userId: string | null
  teamId: string
}

/** A fresh context; with `signIn`, a brand-new user (signed up via the API) with an active team. */
async function newVisitor(browser: Browser, base: string, signIn: boolean): Promise<Visitor> {
  const context = await browser.newContext({ storageState: EMPTY_STATE })
  const page = await context.newPage()
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const email = `e2e-expiry-${tag}@example.com`
  if (!signIn) return { context, page, email, userId: null, teamId: 'no-team' }

  const headers = { Origin: base, Referer: `${base}/` }
  const res = await page.request.post(`${base}/api/auth/sign-up/email`, {
    headers,
    data: { name: `Expiry ${tag}`, email, password: PASSWORD }
  })
  if (!res.ok()) throw new Error(`sign-up failed: ${res.status()} ${await res.text()}`)
  const body = await res.json()
  const team = await createTeam(page, base, `Expiry ${tag}`, `expiry-${tag}`)
  await setActiveTeam(page, base, team.id)
  const teamId = (await activeTeamId(page, base)) ?? team.id
  return { context, page, email, userId: body?.user?.id ?? null, teamId }
}

/** End the user's login on the server only: delete their session rows, keep the cookies. */
async function endLogin(userId: string): Promise<void> {
  const db = openDb(FIXTURE_DIR)
  try {
    await db.execute({ sql: 'delete from session where userId = ?', args: [userId] })
  }
  finally {
    db.close()
  }
}

/** Open the test page and wait until it is hydrated (a click before that does nothing). */
async function openPage(page: Page, base: string, teamId: string, pagePath = spec!.path): Promise<string> {
  const url = surfaceUrl(base, teamId, pagePath)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  // Generous: the dev server compiles the route on first hit.
  await expect(page.getByTestId('se-result')).toBeAttached({ timeout: 180_000 })
  await page.waitForFunction(() => !!(document.querySelector('#__nuxt') as any)?.__vue_app__, null, { timeout: 60_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  return new URL(url).pathname
}

const textInput = (page: Page) => page.locator('input[data-testid="se-input"], [data-testid="se-input"] input').first()
const loginEmail = (page: Page) => page.getByRole('dialog').locator('input[type="email"]')

// Fixtures that declare no `sessionExpiry` block register no tests here.
if (spec) test.describe(`fixture "${FIXTURE}" session expiry`, () => {
  for (const button of ['Save with $fetch', 'Save with useFetch']) {
    // covers: T9
    test(`T9: login ends, "${button}" opens the login window; after sign-in same page, text kept, no reload`, async ({ browser, baseURL }) => {
      const base = baseURL || 'http://localhost:3000'
      const v = await newVisitor(browser, base, true)
      try {
        expect(v.userId, 'sign-up returned a user id').toBeTruthy()
        const path = await openPage(v.page, base, v.teamId)
        await v.page.evaluate(() => { (window as any).__se_marker = 'alive' })

        await endLogin(v.userId!)
        await textInput(v.page).fill(KEPT)
        await v.page.getByRole('button', { name: button }).click()

        await expect(loginEmail(v.page)).toBeVisible({ timeout: 60_000 })
        // The window opens over the page without a navigation: the address stays.
        expect(new URL(v.page.url()).pathname).toBe(path)
        await expect(textInput(v.page)).toHaveValue(KEPT)

        await loginEmail(v.page).fill(v.email)
        await v.page.getByRole('dialog').locator('input[type="password"]').first().fill(PASSWORD)
        await v.page.getByRole('dialog').getByRole('button', { name: SIGN_IN_BUTTON }).first().click()

        await expect(v.page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 })
        await expect.poll(() => new URL(v.page.url()).pathname, { timeout: 30_000 }).toBe(path)
        await expect(textInput(v.page)).toHaveValue(KEPT)
        expect(await v.page.evaluate(() => (window as any).__se_marker)).toBe('alive')
        expect(await isAuthenticated(v.page, base)).toBe(true)
      }
      finally {
        await v.context.close()
      }
    })
  }

  // A page with unsaved changes asks before leaving (useLeaveGuard). The login
  // window must open anyway — a navigation to /auth/login would be held by
  // that question first (#5966, kassa preview).
  const guardedPath = spec.guardedPath
  if (guardedPath) for (const button of ['Save with $fetch', 'Save with useFetch']) {
    // covers: T12
    test(`T12: unsaved changes + login ends, "${button}" opens the login window, no leave question; after sign-in text kept, save works`, async ({ browser, baseURL }) => {
      const base = baseURL || 'http://localhost:3000'
      const v = await newVisitor(browser, base, true)
      try {
        expect(v.userId, 'sign-up returned a user id').toBeTruthy()
        const path = await openPage(v.page, base, v.teamId, guardedPath)

        await endLogin(v.userId!)
        await textInput(v.page).fill(KEPT)
        await v.page.getByRole('button', { name: button }).click()

        await expect(loginEmail(v.page)).toBeVisible({ timeout: 60_000 })
        // No "unsaved changes" question (its buttons carry data-answer).
        await expect(v.page.locator('[data-answer]')).toHaveCount(0)
        await expect(v.page.getByRole('dialog')).toHaveCount(1)
        await expect(textInput(v.page)).toHaveValue(KEPT)

        await loginEmail(v.page).fill(v.email)
        await v.page.getByRole('dialog').locator('input[type="password"]').first().fill(PASSWORD)
        await v.page.getByRole('dialog').getByRole('button', { name: SIGN_IN_BUTTON }).first().click()

        await expect(v.page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 })
        await expect(v.page.locator('[data-answer]')).toHaveCount(0)
        await expect.poll(() => new URL(v.page.url()).pathname, { timeout: 30_000 }).toBe(path)
        await expect(textInput(v.page)).toHaveValue(KEPT)

        await v.page.getByRole('button', { name: button }).click()
        await expect(v.page.getByTestId('se-result')).toHaveText('200', { timeout: 30_000 })
      }
      finally {
        await v.context.close()
      }
    })
  }

  // covers: T10
  test('T10: a visitor who never signed in gets the 401 and stays on the page', async ({ browser, baseURL }) => {
    const base = baseURL || 'http://localhost:3000'
    const v = await newVisitor(browser, base, false)
    try {
      await openPage(v.page, base, v.teamId)
      const before = v.page.url()
      await textInput(v.page).fill(KEPT)
      await v.page.getByRole('button', { name: 'Save with $fetch' }).click()
      await expect(v.page.getByTestId('se-result')).toHaveText('401', { timeout: 30_000 })
      await v.page.waitForLoadState('networkidle').catch(() => {})
      await v.page.waitForTimeout(1000)
      expect(v.page.url()).toBe(before)
      await expect(loginEmail(v.page)).toHaveCount(0)
      await expect(textInput(v.page)).toHaveValue(KEPT)
    }
    finally {
      await v.context.close()
    }
  })

  // covers: T11
  test('T11: a signed-in person with a refused helper token stays on the page, still signed in', async ({ browser, baseURL }) => {
    const base = baseURL || 'http://localhost:3000'
    const v = await newVisitor(browser, base, true)
    try {
      await openPage(v.page, base, v.teamId)
      const before = v.page.url()
      await v.page.getByRole('button', { name: 'Helper call' }).click()
      await expect(v.page.getByTestId('se-result')).toHaveText('401', { timeout: 30_000 })
      // Give the session check time to run and (wrongly) act.
      await v.page.waitForLoadState('networkidle').catch(() => {})
      await v.page.waitForTimeout(1500)
      expect(v.page.url()).toBe(before)
      await expect(loginEmail(v.page)).toHaveCount(0)
      expect(await isAuthenticated(v.page, base)).toBe(true)
    }
    finally {
      await v.context.close()
    }
  })
})
