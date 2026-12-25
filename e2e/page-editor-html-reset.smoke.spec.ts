/**
 * Reset to last save on a page stored as HTML, with live co-editing (#5697, T5).
 * with-collab has live co-editing AND crouton-pages, like velo and kdm. Since #5660 the
 * browser converts stored HTML into the live copy; the server's reset could not convert
 * it and emptied the live copy instead, so Reset left the page empty and a Save then
 * wrote the empty page over the stored text.
 *
 *   T5 — a page whose `en` content is `<p>Old stored text</p>` opens with its text;
 *        type a word, Reset to last save → the old text is there, the word is gone and
 *        nothing reads as unsaved (Reset is disabled again); type again, Save, reload →
 *        the old text and the new word are both there.
 *
 * The page is inserted straight into the fixture's local sqlite (as
 * page-editor-html / page-editor-offline do) and removed afterwards.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { config, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const SEED = 'html-reset-seed'
const TITLE = 'Stored HTML reset seed'
const HTML = '<p>Old stored text</p>'
const THROWN = 'Throwawayword'
const KEPT = 'Keptword'
const EDITOR = '.crouton-editor-blocks .ProseMirror'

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
  return mod.createClient({ url: `file:${join(dir, '.data', 'db', 'sqlite.db')}` })
}

async function storedTranslations(): Promise<string> {
  const db = openDb()
  try {
    const res = await db.execute({ sql: 'select translations from pages_pages where id = ?', args: [SEED] })
    return String(res.rows[0]?.translations ?? '')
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
  await expect(editor).toContainText('Old stored text', { timeout: 30000 })
  const save = page.getByRole('button', { name: 'Save', exact: true }).first()
  return { editor, save }
}

async function typeAtEnd(page: Page, editor: ReturnType<Page['locator']>, word: string) {
  await editor.getByText('Old stored text').click()
  await page.keyboard.press('End')
  await page.keyboard.type(` ${word}`)
  await expect(editor).toContainText(`Old stored text ${word}`)
}

/** The "Reset to last save" item of Save's menu (disabled = nothing unsaved). */
async function resetItem(page: Page) {
  await page.locator('[data-review="editor-save-menu"]').first().click()
  const item = page.getByRole('menuitem', { name: 'Reset to last save' })
  await expect(item).toBeVisible()
  return item
}

if (FIXTURE === 'with-collab') test.describe('Reset to last save on a page stored as HTML (with-collab, #5697)', () => {
  test.beforeAll(async ({ browser, baseURL }) => {
    const page = await browser.newPage()
    await ensureAuthed(page, baseURL || 'http://localhost:3000')
    await page.close()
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
      await db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] })
      await db.execute({
        sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
              values (?, ?, ?, null, ?, 0, 0, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
        args: [SEED, t, u, `/${SEED}`, TITLE, SEED, translations, now, now, u, u]
      })
    } finally {
      db.close()
    }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] }).finally(() => db.close())
  })

  // covers: T5
  test('Reset brings the old text back and drops the typed word; Save + reload keeps old text and the new word', async ({ page, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    await activateFixtureTeam(page, base)

    const pageErrors: string[] = []
    page.on('pageerror', err => pageErrors.push(err.message))

    // 1 — the HTML page opens with its text
    const { editor, save } = await openSeededPage(page, base)

    // 2 — type a word, then Reset to last save
    await typeAtEnd(page, editor, THROWN)
    const item = await resetItem(page)
    await expect(item).not.toHaveAttribute('aria-disabled', 'true')
    const refused = page.waitForResponse(r => r.url().includes(`/pages/${SEED}/discard-live`))
    await item.click()
    await page.locator('[data-review="editor-throw-away-confirm"]').click()
    // The server hands the stored HTML back instead of emptying the live copy
    expect((await refused).status()).toBe(409)

    // 3 — the old text is back, the word is gone, nothing reads as unsaved
    await expect(editor).toContainText('Old stored text', { timeout: 30000 })
    await expect(editor).not.toContainText(THROWN)
    await expect(page.getByText("Couldn't reset to the last save")).toHaveCount(0)
    await expect.poll(async () => {
      const again = await resetItem(page)
      const disabled = await again.getAttribute('aria-disabled')
      await page.keyboard.press('Escape')
      return disabled
    }, { message: 'Reset to last save is disabled again (nothing unsaved)', timeout: 30000 }).toBe('true')
    // Reset never writes the record
    expect(await storedTranslations()).toContain('Old stored text')
    expect(await storedTranslations()).not.toContain(THROWN)

    // 4 — type again, Save, reload: old text and the new word
    await typeAtEnd(page, editor, KEPT)
    await save.click()
    await expect.poll(async () => storedTranslations(), { message: 'the word was saved', timeout: 30000 }).toContain(KEPT)
    expect(await storedTranslations()).toContain('Old stored text')

    await page.reload()
    const reopened = await openSeededPage(page, base)
    await expect(reopened.editor).toContainText(`Old stored text ${KEPT}`, { timeout: 30000 })
    await expect(reopened.editor).not.toContainText(THROWN)
    expect(pageErrors, 'no uncaught error').toEqual([])
  })
})
