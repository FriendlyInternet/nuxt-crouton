/**
 * Bookings full screen smoke (#3079, #3046).
 *
 * #3079 — every Panel on one screen shows the same week, filters, day and view.
 * The admin page mounts the Panel twice (inline + full-screen modal); each used
 * to own its own store, so closing full screen lost everything the user had picked.
 *
 * #3046 — on a phone (below lg) the page shows no inline calendar, only the
 * "Open bookings tool" launcher. Full screen has one fixed "← Bookings" row on top
 * (#5197); under it the calendar's month label row (toggle · label). Month view leaves
 * room for the booking list.
 * Desktop keeps the inline calendar.
 *
 * #4516 — the location tab row is the top row; under it the calendar's month label row
 * (toggle · label), where the toggle folds month ↔ week; tapping the label selects today; the
 * fixed block keeps one full-width line, at its bottom under the calendar.
 *
 * Fixture-scoped: only the `with-bookings` fixture has the admin bookings page.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { test, FIXTURE, ensureAuthed, ensureBookingLocations, surfaceUrl, TEAM_FILE } from './helpers'

const FIRST_HIT = 180000
const PHONE = { width: 390, height: 667 }

// The visible week's day cells (the hidden sizing grid is aria-hidden).
const cells = (scope: Locator | Page) => scope.locator('.grid:not([aria-hidden="true"]) > div > [role="button"]')

// covers: T6 — Show cancelled is a text toggle on the list (first month label or the top of an empty list), #4492
async function showCancelled(scope: Locator, toggle = false): Promise<string | null> {
  const button = scope.getByRole('button', { name: /show cancelled/i })
  if (toggle) await button.click()
  return button.getAttribute('aria-pressed')
}

/** Team id + headers for the fixture team (the way ensureBookingLocations finds it). */
async function team(page: Page, base: string) {
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  const headers = { Origin: base, Referer: `${base}/` }
  const orgsRes = await page.request.get(`${base}/api/auth/organization/list`, { headers })
  const orgs = orgsRes.ok() ? await orgsRes.json().catch(() => []) : []
  const teamId = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === slug)?.id
  expect(teamId, `team id for slug ${slug}`).toBeTruthy()
  return { teamId: teamId as string, headers }
}

/** One cancelled booking at "e2e loc 3" today, slot s3-2 (re-runnable: creates it only when missing). */
async function ensureCancelledBooking(page: Page, baseURL: string | undefined) {
  const base = baseURL || 'http://localhost:3000'
  await ensureBookingLocations(page, baseURL, 3)
  const { teamId, headers } = await team(page, base)
  const locRes = await page.request.get(`${base}/api/teams/${teamId}/bookings-locations`, { headers })
  const locData = await locRes.json()
  const locs: any[] = Array.isArray(locData) ? locData : (locData?.items ?? [])
  const loc3 = locs.find(l => l.title === 'e2e loc 3')
  expect(loc3, 'e2e loc 3 exists').toBeTruthy()
  const today = new Date().toISOString().slice(0, 10)
  const listRes = await page.request.get(`${base}/api/teams/${teamId}/bookings-bookings`, { headers })
  expect(listRes.ok(), `list bookings failed: ${listRes.status()}`).toBeTruthy()
  const listData = await listRes.json()
  const existing: any[] = Array.isArray(listData) ? listData : (listData?.items ?? [])
  const dayOf = (d: unknown) => new Date(d as string).toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' })
  const slotsOf = (s: unknown): string[] => {
    if (Array.isArray(s)) return s.map(String)
    try { const p = JSON.parse(String(s)); return Array.isArray(p) ? p.map(String) : [String(s)] } catch { return [String(s)] }
  }
  const booked = existing.some(b => b.location === loc3.id && dayOf(b.date) === today && slotsOf(b.slot).includes('s3-2'))
  if (booked) return
  const res = await page.request.post(`${base}/api/teams/${teamId}/bookings-bookings`, {
    headers,
    data: { location: loc3.id, date: today, slot: ['s3-2'], quantity: 1, status: 'cancelled' }
  })
  expect(res.ok(), `create booking failed: ${res.status()} ${await res.text()}`).toBeTruthy()
}

/** One booking at "e2e loc 1" on `day` (YYYY-MM-DD), slot s1-0 (re-runnable: creates it only when missing). */
async function ensureBookingOn(page: Page, baseURL: string | undefined, day: string) {
  const base = baseURL || 'http://localhost:3000'
  await ensureBookingLocations(page, baseURL, 1)
  const { teamId, headers } = await team(page, base)
  const locRes = await page.request.get(`${base}/api/teams/${teamId}/bookings-locations`, { headers })
  const locData = await locRes.json()
  const locs: any[] = Array.isArray(locData) ? locData : (locData?.items ?? [])
  const loc1 = locs.find(l => l.title === 'e2e loc 1')
  expect(loc1, 'e2e loc 1 exists').toBeTruthy()
  const listRes = await page.request.get(`${base}/api/teams/${teamId}/bookings-bookings`, { headers })
  expect(listRes.ok(), `list bookings failed: ${listRes.status()}`).toBeTruthy()
  const listData = await listRes.json()
  const existing: any[] = Array.isArray(listData) ? listData : (listData?.items ?? [])
  const dayOf = (d: unknown) => new Date(d as string).toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' })
  if (existing.some(b => b.location === loc1.id && dayOf(b.date) === day && b.status !== 'cancelled')) return
  const res = await page.request.post(`${base}/api/teams/${teamId}/bookings-bookings`, {
    headers,
    data: { location: loc1.id, date: day, slot: ['s1-0'], quantity: 1, status: 'confirmed' }
  })
  expect(res.ok(), `create booking failed: ${res.status()} ${await res.text()}`).toBeTruthy()
}

async function openPage(page: Page, baseURL: string | undefined) {
  const base = baseURL || 'http://localhost:3000'
  const slug = JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
  await ensureAuthed(page, base)
  await page.goto(surfaceUrl(base, slug, '/admin/{team}/bookings'), { waitUntil: 'domcontentloaded' })
  await page.waitForLoadState('networkidle').catch(() => {})
}

async function openFullScreen(page: Page): Promise<Locator> {
  const dialog = page.getByRole('dialog')
  // A click before hydration does nothing, so retry until the modal is open.
  await expect(async () => {
    await page.getByRole('button', { name: 'Open bookings tool' }).click()
    await expect(dialog).toBeVisible({ timeout: 5000 })
  }).toPass({ timeout: FIRST_HIT })
  return dialog
}

const handleOf = (dialog: Locator) => dialog.getByRole('button', { name: 'Switch between week and month' })

const centreY = (b: { y: number, height: number }) => b.y + b.height / 2

// The full-screen modal opens with a scale-in animation; a box measured mid-animation is a few px off
// its resting place (#4586 saw 3–4.3px, different on each retry). Wait for every finite animation to end.
async function settled(page: Page) {
  await page.evaluate(() => Promise.all(
    document.getAnimations()
      .filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
      .map(a => a.finished.catch(() => {})),
  ))
}

async function closeFullScreen(page: Page, dialog: Locator) {
  await dialog.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

// Only the with-bookings fixture has the admin bookings page; other fixtures don't register this suite.
test.describe(FIXTURE === 'with-bookings' ? 'bookings full screen' : 'bookings full screen (not this fixture)', () => {
  if (FIXTURE !== 'with-bookings') return

  test('phone: no inline calendar, only the full-screen button', async ({ page, baseURL }) => {
    await page.setViewportSize(PHONE)
    await openPage(page, baseURL)
    await expect(page.getByRole('button', { name: 'Open bookings tool' })).toBeVisible({ timeout: FIRST_HIT })
    await expect(page.getByText('Tap to see and manage bookings')).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.booking-panel').first()).toBeHidden()
  })

  test('phone: closing and reopening full screen keeps the week, the filter and the day', async ({ page, baseURL }) => {
    await page.setViewportSize(PHONE)
    await openPage(page, baseURL)
    let dialog = await openFullScreen(page)

    const thisWeek = await cells(dialog).first().textContent()
    await dialog.getByRole('button', { name: 'Next week' }).click()
    // Wait for the week to slide in: a day tapped mid-slide moves out of view (the old menu step hid this race)
    await expect(cells(dialog).first()).not.toHaveText(thisWeek ?? '')
    await page.waitForTimeout(500)
    await cells(dialog).nth(3).click()
    await showCancelled(dialog, true)
    await expect(dialog.getByRole('button', { name: /show cancelled/i })).toHaveAttribute('aria-pressed', 'true')
    const fullScreenCells = await cells(dialog).allTextContents()
    await closeFullScreen(page, dialog)

    dialog = await openFullScreen(page)
    expect(await cells(dialog).allTextContents()).toEqual(fullScreenCells)
    expect(await showCancelled(dialog)).toBe('true')
    await expect(cells(dialog).nth(3)).toHaveClass(/bg-elevated/)
  })

  // covers: T5
  test('phone: "Show cancelled" on the list shows and hides a cancelled booking', async ({ page, baseURL }) => {
    await ensureCancelledBooking(page, baseURL)
    await page.setViewportSize({ width: 390, height: 844 })
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)
    const list = dialog.locator('.booking-panel > :nth-child(2)')
    const toggle = list.getByRole('button', { name: /show cancelled/i })
    await expect(toggle).toBeVisible({ timeout: FIRST_HIT })

    // The full-screen store is shared; start from "off" whatever an earlier test left.
    if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(list).not.toContainText('e2e loc 3')

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(list).toContainText('e2e loc 3', { timeout: 15000 })

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(list).not.toContainText('e2e loc 3')
  })

  test('phone: the view carries over', async ({ page, baseURL }) => {
    await page.setViewportSize(PHONE)
    await openPage(page, baseURL)
    let dialog = await openFullScreen(page)
    await expect(dialog.getByRole('button', { name: 'Next week' })).toBeVisible()
    await handleOf(dialog).click()
    await expect(dialog.getByRole('button', { name: 'Next week' })).toHaveCount(0)
    await closeFullScreen(page, dialog)
    dialog = await openFullScreen(page)
    await expect(dialog.getByRole('button', { name: 'Next week' })).toHaveCount(0)
  })

  // covers: T6
  test('phone: full screen has one ← row above the calendar (#5197)', async ({ page, baseURL }) => {
    await page.setViewportSize(PHONE)
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)

    // Hidden screen-reader title; our ← row is a plain div, not the UModal header slot.
    await expect(dialog).toHaveAccessibleName('Bookings')
    await expect(dialog.locator('[data-slot="header"]')).toHaveCount(0)

    const back = dialog.getByRole('button', { name: 'Back', exact: true })
    await expect(back).toHaveCount(1)
    await expect(dialog.getByRole('button', { name: 'Close full screen' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Month', exact: true })).toHaveCount(0)

    // ← sits above the calendar's month label row, at the dialog's left edge.
    await settled(page)
    const backBox = await back.boundingBox()
    const labelBox = await dialog.getByTitle('Go to today').boundingBox()
    const dialogBox = await dialog.boundingBox()
    expect(backBox && labelBox && dialogBox).toBeTruthy()
    expect(backBox!.y + backBox!.height).toBeLessThanOrEqual(labelBox!.y + 1)
    expect(backBox!.x - dialogBox!.x).toBeLessThanOrEqual(16)

    await back.click()
    await expect(dialog).toHaveCount(0)
  })

  test('phone: month view leaves room for the list', async ({ page, baseURL }) => {
    await ensureBookingLocations(page, baseURL, 3)
    await page.setViewportSize(PHONE)
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)
    await handleOf(dialog).click()
    await expect(dialog.getByRole('button', { name: 'Next week' })).toHaveCount(0)

    // The scroll area (map + list) under the fixed filters + calendar.
    const list = dialog.locator('.booking-panel > :nth-child(2)')
    await expect.poll(async () => (await list.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(200)

    // No dots clipped: a rendered month cell holds its whole stack.
    const cell = dialog.locator('[style*="min-height"]').first()
    const fits = await cell.evaluate(el => el.scrollHeight <= el.clientHeight)
    expect(fits).toBe(true)
  })

  // covers: T6 — #5197: the ← row sits above the calendar and never moves; #4516: the toggle at the left of the label folds month ↔ week
  test('phone: ← sits above the calendar and does not move when folding; the chevron folds and unfolds (#5197)', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)
    const panel = dialog.locator('.booking-panel')
    const back = dialog.getByRole('button', { name: 'Back', exact: true })
    const label = dialog.getByTitle('Go to today')
    await expect(label).toBeVisible({ timeout: FIRST_HIT })
    await settled(page)

    const backBox = (await back.boundingBox())!
    const labelBox = (await label.boundingBox())!
    const toggleBox = (await handleOf(dialog).boundingBox())!
    const panelBox = (await panel.boundingBox())!
    // the ← row is above the calendar's label row (#5197)
    expect(backBox.y + backBox.height).toBeLessThanOrEqual(labelBox.y + 1)
    // the toggle is on the same row as the label, at its left
    expect(Math.abs(centreY(toggleBox) - centreY(labelBox))).toBeLessThanOrEqual(4)
    expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(labelBox.x)
    // both are sm ghost buttons
    expect(Math.abs(toggleBox.height - backBox.height)).toBeLessThanOrEqual(1)
    // the location tab row (several locations) is the very top row, the label row under it (#4516)
    const tabRow = dialog.locator('.booking-panel > :first-child').getByRole('tablist')
    if (await tabRow.count() > 0) {
      const tabBox = (await tabRow.first().boundingBox())!
      expect(tabBox.y - panelBox.y).toBeLessThanOrEqual(16)
      expect(labelBox.y).toBeGreaterThanOrEqual(tabBox.y + tabBox.height - 1)
    }
    else {
      expect(labelBox.y - panelBox.y).toBeLessThanOrEqual(16)
    }

    const scroll = dialog.locator('.booking-panel > :nth-child(2)')
    const positions = async () => ({
      list: await scroll.evaluate(el => el.scrollTop),
      win: await page.evaluate(() => window.scrollY),
    })
    const before = await positions()

    // week → month: the toggle opens the month
    await expect(handleOf(dialog)).toHaveAttribute('aria-expanded', 'false')
    await handleOf(dialog).click()
    await expect(handleOf(dialog)).toHaveAttribute('aria-expanded', 'true')
    await expect(dialog.getByRole('button', { name: 'Next month' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Next week' })).toHaveCount(0)
    expect(await positions()).toEqual(before)

    // #4586 / #5197: the toggle and ← stay exactly where they were in week view
    await settled(page)
    const toggleMonth = (await handleOf(dialog).boundingBox())!
    const backMonth = (await back.boundingBox())!
    expect(Math.abs(toggleMonth.y - toggleBox.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(toggleMonth.x - toggleBox.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(backMonth.y - backBox.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(backMonth.x - backBox.x)).toBeLessThanOrEqual(0.5)

    // month → week: the toggle folds to one week row
    await handleOf(dialog).click()
    await expect(handleOf(dialog)).toHaveAttribute('aria-expanded', 'false')
    await expect(dialog.getByRole('button', { name: 'Next week' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Next month' })).toHaveCount(0)
    expect(await positions()).toEqual(before)

    // #5197: ← and the toggle are still in the same place after folding back to week
    await settled(page)
    const toggleWeek = (await handleOf(dialog).boundingBox())!
    const backWeek = (await back.boundingBox())!
    expect(Math.abs(toggleWeek.y - toggleBox.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(toggleWeek.x - toggleBox.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(backWeek.y - backBox.y)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(backWeek.x - backBox.x)).toBeLessThanOrEqual(0.5)
  })

  // covers: T5 — #4516: the label is the Today button; it shows and selects today
  test('phone: tapping the month label jumps to today and selects it', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)
    const todayCell = () => cells(dialog).filter({ has: page.locator('.text-primary') })

    // Week view
    const first = await cells(dialog).first().textContent()
    await dialog.getByRole('button', { name: 'Next week' }).click()
    await expect(cells(dialog).first()).not.toHaveText(first ?? '')
    await page.waitForTimeout(500)
    await dialog.getByRole('button', { name: 'Next week' }).click()
    await page.waitForTimeout(500)
    await dialog.getByTitle('Go to today').click()
    await expect(todayCell()).toHaveCount(1)
    await expect(todayCell()).toHaveClass(/bg-elevated/)

    // Month view
    await handleOf(dialog).click()
    await expect(dialog.getByRole('button', { name: 'Next month' })).toBeVisible()
    const monthLabel = dialog.getByRole('button', { name: 'Go to today' })
    const thisMonth = await monthLabel.textContent()
    await dialog.getByRole('button', { name: 'Next month' }).click()
    await expect(monthLabel).not.toHaveText(thisMonth ?? '')
    await page.waitForTimeout(500)
    await monthLabel.click()
    await expect(monthLabel).toHaveText(thisMonth ?? '')
    // The selected day's cell is highlighted (bg-elevated, number in text-primary)
    const day = String(new Date().getDate())
    // (the current month's full cells are the `group` divs; neighbour months render cheaper ones)
    const todayInMonth = dialog.locator('div.group[style*="min-height"]')
      .filter({ has: page.locator('span.text-primary', { hasText: new RegExp(`^${day}$`) }) })
    await expect(todayInMonth.first()).toBeVisible()
    await expect(todayInMonth.first()).toHaveClass(/bg-elevated/)
  })

  // covers: T11 — #4516 option A: the tab row draws no line of its own; since the tab row moved to the
  // top (owner, 25 Nov), the one divider sits under the calendar and the underline at the tab row's bottom
  test('phone: the selected location keeps its green underline on the one line', async ({ page, baseURL }) => {
    await ensureBookingLocations(page, baseURL, 3)
    await page.setViewportSize({ width: 390, height: 844 })
    await openPage(page, baseURL)
    const dialog = await openFullScreen(page)
    const tablist = dialog.locator('[role=tablist]').first()
    await expect(tablist).toBeVisible({ timeout: FIRST_HIT })
    await tablist.getByRole('tab').nth(1).click()
    await page.waitForTimeout(300)

    const probe = await tablist.evaluate((list) => {
      list.scrollTop = 0
      const ind = list.querySelector('[data-slot="indicator"]')!
      const r = ind.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const lb = list.getBoundingClientRect()
      return {
        scrollHeight: list.scrollHeight,
        clientHeight: list.clientHeight,
        border: getComputedStyle(list).borderBottomWidth,
        hitIsIndicator: hit === ind || ind.contains(hit),
        indBottom: r.bottom,
        rowBottom: lb.bottom,
      }
    })
    expect(probe.scrollHeight).toBe(probe.clientHeight)
    expect(probe.border).toBe('0px')
    expect(probe.hitIsIndicator).toBe(true)
    expect(Math.abs(probe.indBottom - probe.rowBottom)).toBeLessThanOrEqual(1)
  })

  // #4516 (owner, 25 Nov, iPhone): one tap on a month day always selects it. The hover-only "+"
  // strip at the bottom of a day must not catch the tap on a touch screen and open the form.
  test.describe('touch screen', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

    test('phone (touch): tapping the lower part of an empty month day selects it, no form opens', async ({ page, baseURL }) => {
      // with a location, the strip's tap would really open the form (not the "no locations" warning)
      await ensureBookingLocations(page, baseURL, 1)
      await openPage(page, baseURL)
      const dialog = await openFullScreen(page)
      await handleOf(dialog).tap()
      await expect(dialog.getByRole('button', { name: 'Next month' })).toBeVisible({ timeout: FIRST_HIT })
      await page.waitForTimeout(500)
      // An empty, open, unselected day of this month, numbered 7–25. Only this month's days count:
      // a six-week grid can also show the next month's 7–13 (December 2026 shows 4–10 January),
      // so days drawn outside the month (`data-outside-view` on the day button) are left out.
      // The day button is reka-ui's cell trigger, a `<div role="button">`, not a `<button>`.
      const inMonth = '[role="button"][data-slot="cellTrigger"]:not([data-outside-view]) div.group[style*="min-height"]'
      // `.first()` below is kept as a second guard (main, #4643): this month's cell comes first in the DOM.
      const cell = (n: string) => dialog.locator(inMonth)
        .filter({ has: page.locator('span', { hasText: new RegExp(`^${n}$`) }) })
      const empty = dialog.locator(`${inMonth}:not(.cursor-pointer):not(.opacity-40):not(.bg-elevated)`)
      const numbers = (await empty.locator('> span').allTextContents()).map(s => s.trim())
      const n = numbers.find(s => Number(s) >= 7 && Number(s) <= 25)
      expect(n, 'an empty day between the 7th and the 25th').toBeTruthy()
      const day = cell(n!).first()
      const box = (await day.boundingBox())!
      // the strip sits on the bottom edge of the day: tap 3px above the bottom
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 3)

      await expect(day).toHaveClass(/bg-elevated/)
      await expect(dialog.getByText('New booking for')).toHaveCount(0)
      // the strip is not drawn at all on touch (no invisible hit area)
      await expect(day.locator('button')).toBeHidden()
    })

    // #4516 (owner, 25 Nov, iPhone): tap a day with bookings, then another day — only the
    // second is highlighted. Reproduced in WebKit (iPhone 13): nothing hover/focus-only stayed on
    // the booked day; it was its permanent "has bookings" tint, which also hid the selected look.
    test('phone (touch): a tapped day with bookings is not left highlighted after tapping another day', async ({ page, baseURL }) => {
      const now = new Date()
      const ymd = (d: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      await ensureBookingOn(page, baseURL, ymd(12))
      await openPage(page, baseURL)
      const dialog = await openFullScreen(page)
      await handleOf(dialog).tap()
      await expect(dialog.getByRole('button', { name: 'Next month' })).toBeVisible({ timeout: FIRST_HIT })
      await page.waitForTimeout(500)
      // days 7–25 have a unique number in the month grid
      const cell = (n: number) => dialog.locator('div.group[style*="min-height"]')
        .filter({ has: page.locator('> span', { hasText: new RegExp(`^${n}$`) }) })
      const booked = cell(12)
      const other = cell(13)
      const plain = cell(14)
      await expect(booked).toHaveCount(1)
      await expect(booked).toHaveClass(/cursor-pointer/)
      // start from neither selected (the shared store may hold a day from an earlier test)
      await cell(20).tap()
      await expect(cell(20)).toHaveClass(/bg-elevated/)
      await page.waitForTimeout(300)
      const bg = (l: Locator) => l.evaluate(el => getComputedStyle(el).backgroundColor)

      await booked.tap()
      await expect(booked).toHaveClass(/bg-elevated/)
      await page.waitForTimeout(300)
      const selectedBg = await bg(booked)
      await other.tap()
      await expect(other).toHaveClass(/bg-elevated/)
      await page.waitForTimeout(300)

      // the selected look is the same with or without bookings
      expect(await bg(other)).toBe(selectedBg)
      // the booked day now looks like any unselected day: no background left on it
      await expect(booked).not.toHaveClass(/(^|\s)bg-elevated(\s|$)/)
      expect(await bg(booked)).toBe(await bg(plain))
    })
  })

  test('desktop: no full-screen button, inline week navigation still works', async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openPage(page, baseURL)
    // The phone launcher card (hint + big button) must stay off the desktop page.
    await expect(page.getByRole('button', { name: 'Open bookings tool' })).toBeHidden()
    await expect(page.getByText('Tap to see and manage bookings')).toBeHidden()
    const inline = page.locator('.booking-panel').first()
    await expect(inline).toBeVisible()
    const before = await cells(inline).allTextContents()
    await inline.getByRole('button', { name: 'Next week' }).click()
    await expect.poll(async () => cells(inline).allTextContents()).not.toEqual(before)
  })
})
