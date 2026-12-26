/**
 * The Reset and Restore questions open ON TOP of History (#5760).
 * All Nuxt UI overlays teleport to <body> with the same z-index, so the one added last wins.
 * The questions used to be in the page from the start, so they opened behind History — and
 * on a phone behind the ⋯ sheet, which is added after page load. Now each question is
 * mounted only while open, so it lands last. with-collab has the activity log
 * (crouton-events), so the editor shows History and Reset lives in its unsaved card.
 *
 * Every click below is a NORMAL click (no `force`): Playwright refuses to click an element
 * another one covers ("intercepts pointer events"), so the click itself is the check.
 *
 *   T2 — 1280 px: type a word → ⋯ → History → Reset to last save → the question's Reset
 *        button takes the click and the reset request is sent.
 *   T3 — 390 px: the same, with History as the second screen of the phone ⋯ sheet.
 *   T4 — 390 px: save A, save B; ⋯ → History → Restore the older copy → the question's
 *        Restore button takes the click and A is back (B gone).
 *
 * The page is inserted straight into the fixture's local sqlite (as page-editor-html-reset
 * does) and removed afterwards, with its kept copies and History lines.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { config, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const SEED = 'confirm-on-top-seed'
const TITLE = 'Confirm on top seed'
const HTML = '<p>Seed text</p>'
// `:visible` — below the lg breakpoint CroutonWorkspaceLayout renders the editor twice: in the
// laptop panel (hidden with CSS, earlier in the DOM) and in the phone slide-over. Only the
// slide-over copy is on screen, so every lookup skips the hidden copy.
const EDITOR = '.crouton-editor-blocks .ProseMirror:visible'
const MORE = '[data-review="editor-more"]:visible'
const LAPTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }

function teamSlug(): string {
  return JSON.parse(readFileSync(TEAM_FILE, 'utf8')).slug
}

function headers(base: string) {
  return { Origin: base, Referer: `${base}/` }
}

/** The fixture's local sqlite file (see document-scroll.smoke.spec.ts). */
function openDb(): any {
  const dir = join(__dirname, '..', 'fixtures', FIXTURE)
  const req = createRequire(join(dir, 'package.json'))
  let mod: any
  try {
    mod = req('@libsql/client')
  } catch {
    mod = createRequire(__filename)('@libsql/client')
  }
  return waitOnLocks(mod.createClient({ url: `file:${join(dir, '.data', 'db', 'sqlite.db')}` }))
}

/**
 * Wait up to 10 s for the dev server's write lock instead of failing at once with
 * SQLITE_BUSY: live co-editing and the save write the same file while a step reads it or
 * the cleanup deletes the seed. Every execute waits for the PRAGMA first.
 */
function waitOnLocks(client: any): any {
  const ready = client.execute('PRAGMA busy_timeout = 10000')
  const execute = client.execute.bind(client)
  client.execute = async (stmt: unknown) => {
    await ready
    return execute(stmt)
  }
  return client
}

async function storedTranslations(): Promise<string> {
  const db = openDb()
  try {
    const res = await db.execute({ sql: 'select translations from pages_pages where id = ?', args: [SEED] })
    return String(res.rows[0]?.translations ?? '')
  } catch (err: any) {
    // The dev server may be mid-write (the save, its History line): report "not there yet"
    // so expect.poll retries instead of failing on the first SQLITE_BUSY.
    if (/SQLITE_BUSY|database is locked/.test(String(err?.code ?? err?.message ?? err))) return ''
    throw err
  } finally {
    db.close()
  }
}

/** Make the fixture team active (another spec may leave a second team active, #4601). */
async function activateFixtureTeam(page: Page, base: string): Promise<void> {
  const res = await page.request.get(`${base}/api/auth/organization/list`, { headers: headers(base) })
  const orgs = res.ok() ? await res.json().catch(() => []) : []
  const id = (Array.isArray(orgs) ? orgs : []).find((o: any) => o.slug === teamSlug())?.id
  expect(id, 'fixture team id').toBeTruthy()
  const set = await page.request.post(`${base}/api/auth/organization/set-active`, { headers: headers(base), data: { organizationId: id } })
  expect(set.ok(), `set-active failed: ${set.status()}`).toBeTruthy()
}

async function openSeededPage(page: Page, base: string) {
  await page.goto(`${base}/admin/${teamSlug()}/workspace`)
  await expect(page.getByRole('dialog', { name: 'Welcome back!' }), 'landed on the login page').toBeHidden({ timeout: 5000 })
  await page.getByText(TITLE, { exact: true }).first().click()
  const editor = page.locator(EDITOR).first()
  await expect(editor).toBeVisible({ timeout: 60000 })
  // Editable = the live copy has loaded and the editor is attached to it
  await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 60000 })
  await expect(editor).toContainText('Seed text', { timeout: 30000 })
  const save = page.getByRole('button', { name: 'Save', exact: true }).first()
  return { editor, save }
}

async function typeAtEnd(page: Page, editor: ReturnType<Page['locator']>, word: string) {
  await editor.getByText('Seed text').click()
  await page.keyboard.press('End')
  await page.keyboard.type(` ${word}`)
  await expect(editor).toContainText(word)
}

/** Laptop: ⋯ is a dropdown menu, History a slide-over. Returns the open History panel. */
async function openHistoryLaptop(page: Page) {
  await page.locator(MORE).first().click()
  await page.getByRole('menuitem', { name: 'History' }).click()
  const panel = page.getByRole('dialog').filter({ hasText: 'Page history' })
  await expect(panel).toBeVisible()
  return panel
}

/** Phone: ⋯ is a bottom sheet; History is its second screen. Returns that screen. */
async function openHistoryPhone(page: Page) {
  await page.locator(MORE).first().click()
  await page.locator('[data-review="editor-more-history"]:visible').click()
  const panel = page.locator('[data-review="editor-more-panel-history"]')
  await expect(panel).toBeVisible()
  return panel
}

async function setUp(page: Page, base: string, size: { width: number, height: number }) {
  await page.setViewportSize(size)
  await ensureAuthed(page, base)
  await activateFixtureTeam(page, base)
}

/** Reset from History's unsaved card, then click the question's Reset normally. */
async function resetFromHistory(page: Page, history: ReturnType<Page['locator']>) {
  const card = history.locator('[data-review="history-unsaved-card"]')
  await expect(card).toBeVisible({ timeout: 30000 })
  await card.getByRole('button', { name: 'Reset to last save' }).click()
  const sent = page.waitForRequest(r => r.method() === 'POST' && r.url().includes(`/pages/${SEED}/discard-live`))
  await page.locator('[data-review="editor-throw-away-confirm"]').click()
  await sent
}

/** Click Save and wait for the page's PATCH to reply OK. */
async function saveAndWait(page: Page, save: ReturnType<Page['locator']>) {
  const reply = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes(`/pages-pages/${SEED}`), { timeout: 60000 })
  await save.click()
  const res = await reply
  expect(res.ok(), `save failed: ${res.status()}`).toBeTruthy()
}

async function removeSeed(): Promise<void> {
  const db = openDb()
  try {
    await db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] })
    await db.execute({ sql: 'delete from pages_versions where pageId = ?', args: [SEED] })
    await db.execute({ sql: 'delete from crouton_events where item_id = ?', args: [SEED] })
  } finally {
    db.close()
  }
}

if (FIXTURE === 'with-collab') test.describe('Reset / Restore questions open on top of History (with-collab, #5760)', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    const page = await browser.newPage()
    await ensureAuthed(page, baseURL || 'http://localhost:3000')
    await page.close()
    await removeSeed()
    const db = openDb()
    try {
      const team = await db.execute({ sql: 'select id from organization where slug = ?', args: [teamSlug()] })
      const user = await db.execute({ sql: 'select id from user where email = ?', args: [config.testUser.email] })
      const t = team.rows[0]?.id as string
      const u = user.rows[0]?.id as string
      expect(t, 'fixture team row').toBeTruthy()
      expect(u, 'fixture user row').toBeTruthy()
      const now = Math.floor(Date.now() / 1000)
      const translations = JSON.stringify({ en: { title: TITLE, slug: SEED, content: HTML } })
      await db.execute({
        sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
              values (?, ?, ?, null, ?, 0, 0, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
        args: [SEED, t, u, `/${SEED}`, TITLE, SEED, translations, now, now, u, u]
      })
    } finally {
      db.close()
    }
  })

  test.afterAll(() => removeSeed())

  // covers: T2
  test('1280 px: the Reset question opened from History takes a normal click and sends the reset', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await setUp(page, base, LAPTOP)
    const { editor } = await openSeededPage(page, base)
    await typeAtEnd(page, editor, 'Laptopword')
    const history = await openHistoryLaptop(page)
    await resetFromHistory(page, history)
    await expect(editor).not.toContainText('Laptopword', { timeout: 30000 })
  })

  // covers: T3
  test('390 px: the Reset question opened from the phone sheet takes a normal click and sends the reset', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await setUp(page, base, PHONE)
    const { editor } = await openSeededPage(page, base)
    await typeAtEnd(page, editor, 'Phoneword')
    const history = await openHistoryPhone(page)
    await resetFromHistory(page, history)
    await expect(editor).not.toContainText('Phoneword', { timeout: 30000 })
  })

  // covers: T4
  test('390 px: the Restore question takes a normal click and puts the older text back', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await setUp(page, base, PHONE)
    const { editor, save } = await openSeededPage(page, base)

    // Two saves: each keeps a copy of the NEW text, and the copy equal to the saved text
    // offers no Restore button ("already saved") — so the older copy (A) is the one to restore.
    // Wait for the save's reply, not a poll of the sqlite file: the PATCH writes the page, its
    // kept copy and its History line before replying, and reading the file mid-save can make the
    // server's History write fail with SQLITE_BUSY (one line instead of two).
    await typeAtEnd(page, editor, 'Alphaword')
    await saveAndWait(page, save)
    expect(await storedTranslations(), 'A was saved').toContain('Alphaword')
    await typeAtEnd(page, editor, 'Betaword')
    await saveAndWait(page, save)
    expect(await storedTranslations(), 'B was saved').toContain('Betaword')

    const history = await openHistoryPhone(page)
    // The History line is written after the save's reply, so wait for both
    const restoreButtons = history.locator('[data-review="history-restore-version"]')
    await expect(restoreButtons).toHaveCount(2, { timeout: 30000 })
    await restoreButtons.last().click()
    const confirm = page.locator('[data-review="history-restore-confirm"]')
    await expect(confirm).toBeVisible({ timeout: 30000 })
    await confirm.click()

    await expect(editor).toContainText('Alphaword', { timeout: 30000 })
    await expect(editor).not.toContainText('Betaword')
  })
})
