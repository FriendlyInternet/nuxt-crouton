/**
 * Page editor while the live connection drops (#5639, T5 of #5620). with-collab has
 * live co-editing AND crouton-pages, like velo and kdm. Losing the room socket used to
 * swap the editor for a fresh one built from the last save (text typed meanwhile was
 * lost) and the toolbar then read the destroyed editor: TypeError on
 * `extensionManager.extensions`, a 500 page on review builds.
 *
 *   T5 — with a page open, close the page's room socket and refuse new ones
 *        (Playwright `routeWebSocket`), type a word, Save, allow sockets again:
 *        the SAME editor element is still there, no page error, the word is in the
 *        database and a second window opens the page with the word.
 *
 * The page is inserted straight into the fixture's local sqlite (as
 * page-editor-html does) with TipTap JSON content, and removed afterwards.
 */
import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { config, ensureAuthed, AUTH_FILE, TEAM_FILE, FIXTURE } from './helpers'

const SEED = 'offline-edit-seed'
const TITLE = 'Offline edit seed'
const WORD = 'Offlineword'
const CONTENT = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old stored text' }] }] }
/** The page's own room socket (dev: same-origin crossws), not the team sync room. */
const ROOM_SOCKET = new RegExp(`/api/collab/pagesPages-${SEED}/ws`)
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
  // Desktop: the editor opens in the workspace's side pane (a slide-over only on a phone)
  const editor = page.locator(EDITOR).first()
  await expect(editor).toBeVisible({ timeout: 60000 })
  // Editable = the live copy has loaded and the editor is attached to it
  await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 60000 })
  await expect(editor).toContainText('Old stored text', { timeout: 30000 })
  const save = page.getByRole('button', { name: 'Save', exact: true }).first()
  return { editor, save }
}

/**
 * Route the page's room socket through Playwright. While `blocked`, a new socket is
 * closed at once (never reaches the server); otherwise it is passed through and every
 * message the server sends is counted, so the test can tell a real (re)connection.
 */
function routeRoomSocket(page: Page) {
  const state = { blocked: false, live: [] as { client: WebSocketRoute, server: WebSocketRoute, fromServer: number }[], refused: 0 }
  const ready = page.routeWebSocket(ROOM_SOCKET, (client) => {
    if (state.blocked) {
      state.refused++
      client.close({ code: 1011, reason: 'e2e: connection refused' })
      return
    }
    const server = client.connectToServer()
    const entry = { client, server, fromServer: 0 }
    state.live.push(entry)
    client.onMessage(m => server.send(m))
    server.onMessage((m) => {
      entry.fromServer++
      client.send(m)
    })
    client.onClose(() => server.close().catch(() => {}))
    server.onClose(() => client.close().catch(() => {}))
  })
  return { state, ready }
}

/** The editor element of the first load, kept on window, is still the one on the page. */
function sameEditor(page: Page): Promise<boolean> {
  return page.evaluate((selector) => {
    const kept = (window as any).__e2eEditor as Element | undefined
    const now = document.querySelector(selector)
    return !!kept && kept.isConnected && kept === now
  }, EDITOR)
}

if (FIXTURE === 'with-collab') test.describe('page editor while the live connection drops (with-collab, #5639)', () => {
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
      const translations = JSON.stringify({ en: { title: TITLE, slug: SEED, content: CONTENT } })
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
  test('keeps the same editor and the typed word through a dropped connection; Save stores it; a second window gets it', async ({ page, browser, baseURL }) => {
    test.setTimeout(300000)
    const base = baseURL || 'http://localhost:3000'
    await ensureAuthed(page, base)
    await activateFixtureTeam(page, base)

    const pageErrors: string[] = []
    page.on('pageerror', err => pageErrors.push(err.message))

    const room = routeRoomSocket(page)
    await room.ready

    // 1 — open the page; the live copy loads over a real room socket
    const { editor, save } = await openSeededPage(page, base)
    await expect.poll(() => room.state.live.some(c => c.fromServer > 0), { message: 'the room socket received the room state', timeout: 60000 }).toBe(true)
    await page.evaluate((selector) => {
      (window as any).__e2eEditor = document.querySelector(selector)
    }, EDITOR)
    expect(await sameEditor(page)).toBe(true)

    // 2 — drop the connection and refuse new ones
    room.state.blocked = true
    for (const c of room.state.live) await c.client.close({ code: 1006, reason: 'e2e: connection dropped' }).catch(() => {})
    await expect.poll(() => room.state.refused, { message: 'the page tried to reconnect and was refused', timeout: 60000 }).toBeGreaterThan(0)
    expect(await sameEditor(page), 'the editor was not replaced when the connection dropped').toBe(true)
    await expect(editor).toHaveAttribute('contenteditable', 'true')

    // 3 — type a word while offline, then Save
    await editor.getByText('Old stored text').click()
    await page.keyboard.press('End')
    await page.keyboard.type(` ${WORD}`)
    await expect(editor).toContainText(`Old stored text ${WORD}`)
    await save.click()
    await expect.poll(async () => storedTranslations(), { message: 'the word was saved', timeout: 30000 }).toContain(WORD)
    expect(await sameEditor(page), 'the editor was not replaced by the save').toBe(true)

    // 4 — allow sockets again and reconnect at once (the composable listens for `online`)
    const before = room.state.live.length
    room.state.blocked = false
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => room.state.live.slice(before).some(c => c.fromServer > 0), { message: 'the page reconnected to the room', timeout: 90000 }).toBe(true)
    await page.waitForTimeout(1500)

    // 5 — the same editor, with the word, and no page error
    expect(await sameEditor(page), 'the editor was not replaced on reconnect').toBe(true)
    await expect(editor).toContainText(`Old stored text ${WORD}`)
    await expect(editor).toHaveAttribute('contenteditable', 'true')
    expect(pageErrors, 'no uncaught error while offline or on reconnect').toEqual([])

    // 6 — a second window opens the page and sees the word
    const ctxB = await browser.newContext({ storageState: AUTH_FILE })
    try {
      const b = await ctxB.newPage()
      await ensureAuthed(b, base)
      const second = await openSeededPage(b, base)
      await expect(second.editor).toContainText(`Old stored text ${WORD}`, { timeout: 30000 })
      // The word appears once: the reconnect merged the offline edit, it did not double the page (#3983)
      expect(((await second.editor.textContent()) ?? '').split(WORD).length - 1).toBe(1)
    } finally {
      await ctxB.close()
    }
  })
})
