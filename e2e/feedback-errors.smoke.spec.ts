/**
 * The feedback Console plugin leaves Vue's errorHandler to Nuxt (#5626).
 *
 * Nuxt sets a start-up error handler and removes it once loading ends — but only if it
 * is still its own function. The plugin used to wrap it, so every component error for
 * the rest of the visit replaced the page with Nuxt's error page. Now:
 *   T3 — after loading, a component that throws in render and a click handler that
 *        throws leave the page standing, and each is sent to the log endpoint ONCE;
 *   T4 — an error while the page is still starting up still shows Nuxt's error page,
 *        and is logged through Nuxt's `app:error` hook ("[Vue] app:error …").
 *
 * Surface: fixtures/with-devtools/app/pages/admin/[team]/error-check.vue.
 * Registered only on with-devtools (it loads crouton-feedback), like feedback-developer.smoke.spec.ts.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { ensureAuthed, surfaceUrl, TEAM_FILE, FIXTURE } from './helpers'

interface SentEntry { level: string, msg: string, repeat?: number }

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

/** Every entry the page sends to /api/_feedback/logs (timer flush or beacon). */
function collectSentLogs(page: Page): SentEntry[] {
  const sent: SentEntry[] = []
  page.on('request', (req) => {
    if (!req.url().includes('/api/_feedback/logs')) return
    try {
      const body = req.postDataJSON() as { entries?: SentEntry[] } | null
      for (const e of body?.entries ?? []) sent.push(e)
    }
    catch { /* not JSON — ignore */ }
  })
  return sent
}

/** How many times an error-level entry containing `marker` was sent (a `repeat` counts as more than one). */
function errorCount(sent: SentEntry[], marker: string): number {
  return sent
    .filter(e => e.level === 'error' && typeof e.msg === 'string' && e.msg.includes(marker))
    .reduce((n, e) => n + (e.repeat ?? 1), 0)
}

if (FIXTURE === 'with-devtools') test.describe('component errors and the error page (with-devtools, #5626)', () => {
  // covers: T3
  test('after loading: a render error and a click error leave the page standing, each logged once', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    const sent = collectSentLogs(page)

    await page.goto(`${surfaceUrl(base, teamSlug(), '/admin/{team}/error-check')}?boom=render`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    const alive = page.getByTestId('error-check-alive')
    await expect(alive).toBeVisible({ timeout: 180000 })

    await page.getByRole('button', { name: 'Break child' }).click()
    await page.getByRole('button', { name: 'Break click' }).click()

    // The sender flushes every 5 s; wait until both markers arrive, then a bit more so a
    // duplicate would have had time to show up too.
    await expect.poll(() => errorCount(sent, 'e2e-boom-render'), { timeout: 20000 }).toBeGreaterThan(0)
    await expect.poll(() => errorCount(sent, 'e2e-boom-click'), { timeout: 20000 }).toBeGreaterThan(0)
    await page.waitForTimeout(7000)

    await expect(alive).toBeVisible()
    expect(errorCount(sent, 'e2e-boom-render')).toBe(1)
    expect(errorCount(sent, 'e2e-boom-click')).toBe(1)
  })

  // covers: T4
  test('while starting up: an error still shows the error page and is logged via app:error', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    const sent = collectSentLogs(page)

    await page.goto(`${surfaceUrl(base, teamSlug(), '/admin/{team}/error-check')}?boom=startup`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})

    await expect.poll(
      () => sent.filter(e => e.level === 'error' && e.msg.startsWith('[Vue] app:error') && e.msg.includes('e2e-boom-startup')).length,
      { timeout: 60000 }
    ).toBeGreaterThan(0)
    await expect(page.getByTestId('error-check-alive')).toBeHidden()
  })
})
