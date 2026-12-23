/**
 * Page stored as HTML (#5615). with-pages has no live co-editing, so the page editor
 * runs on the stored content. A page saved before the editor stored JSON holds HTML:
 * it used to open empty and locked (contenteditable=false).
 *
 *   T4 — a page whose `en` content is `<p>Old stored text</p><img …>` opens with the
 *        text and the image in an editable editor; opening sends no save and leaves
 *        the row untouched; typing + Save + reopening keeps old text, image and new.
 *
 * The page is inserted straight into the fixture's local sqlite (as document-scroll
 * does) and removed afterwards.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { config, ensureAuthed, TEAM_FILE, FIXTURE } from './helpers'

const PHONE = { width: 390, height: 844 }
const SEED = 'html-content-seed'
const TITLE = 'Stored HTML seed'
const HTML = '<p>Old stored text</p><img src="/favicon.ico">'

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
  const dialog = page.locator('[data-slot=content][role=dialog]').last()
  await expect(dialog).toBeVisible({ timeout: 60000 })
  const editor = dialog.locator('.ProseMirror').first()
  await expect(editor).toBeVisible({ timeout: 60000 })
  return { dialog, editor }
}

if (FIXTURE === 'with-pages') test.describe('page stored as HTML (with-pages, #5615)', () => {
  let inserted = ''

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
      inserted = JSON.stringify({ en: { title: TITLE, slug: SEED, content: HTML } })
      await db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] })
      await db.execute({
        sql: `insert into pages_pages (id, teamId, owner, parentId, path, depth, "order", title, slug, pageType, status, visibility, showInNavigation, translations, createdAt, updatedAt, createdBy, updatedBy)
              values (?, ?, ?, null, ?, 0, 0, ?, ?, 'regular', 'draft', 'public', 1, ?, ?, ?, ?, ?)`,
        args: [SEED, t, u, `/${SEED}`, TITLE, SEED, inserted, now, now, u, u]
      })
    } finally {
      db.close()
    }
  })

  test.afterAll(() => {
    const db = openDb()
    return db.execute({ sql: 'delete from pages_pages where id = ?', args: [SEED] }).finally(() => db.close())
  })

  // covers: T4
  test('opens with its text and image, editable, sends nothing; typing + Save keeps old and new', async ({ page, baseURL }) => {
    test.setTimeout(240000)
    const base = baseURL || 'http://localhost:3000'
    await page.setViewportSize(PHONE)
    await ensureAuthed(page, base)
    await activateFixtureTeam(page, base)

    const writes: string[] = []
    page.on('request', (req) => {
      if (req.method() !== 'GET' && /pages-pages/.test(req.url())) writes.push(`${req.method()} ${req.url()}`)
    })

    // 1 — the stored text and image are in the editor, and it can be typed in
    const { dialog, editor } = await openSeededPage(page, base)
    await expect(editor).toContainText('Old stored text', { timeout: 30000 })
    await expect(editor.locator('img')).toHaveCount(1)
    await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 30000 })

    // 2 — opening saved nothing: no write request, the row is unchanged
    await page.waitForTimeout(1500)
    expect(writes, 'no save was sent while opening').toEqual([])
    expect(await storedTranslations()).toBe(inserted)

    // 3 — type at the end of the text, save, reopen: old text, image and new text
    await editor.getByText('Old stored text').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Fresh')
    await expect(editor).toContainText('Old stored text Fresh')
    await dialog.getByRole('button', { name: 'Save', exact: true }).first().click()
    await expect.poll(async () => storedTranslations(), { timeout: 30000 }).toContain('Fresh')
    const content = JSON.parse(await storedTranslations())?.en?.content
    const saved = typeof content === 'string' ? content : JSON.stringify(content)
    expect(saved).toContain('Old stored text')
    expect(saved).toContain('"type":"image"')

    await page.reload()
    const again = await openSeededPage(page, base)
    await expect(again.editor).toContainText('Old stored text Fresh', { timeout: 30000 })
    await expect(again.editor.locator('img')).toHaveCount(1)
  })
})
