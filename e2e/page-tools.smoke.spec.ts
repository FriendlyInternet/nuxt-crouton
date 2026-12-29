/**
 * Page tools smoke (#5945) — the with-page-tools fixture: a throwaway site with
 * Claude's page tools, signed in to by scripts/eval-golden/site-sign-in.mjs
 * over plain HTTP (no browser), the way a test run gives a model a connector.
 *
 *   E2E_FIXTURE=with-page-tools pnpm test:e2e e2e/page-tools.smoke.spec.ts
 *
 * Opens no browser page, so it imports `test` from @playwright/test (the
 * helpers' `test` always opens one for the console guard), and talks to the
 * site with Node's fetch (Playwright's `request` carries the saved session).
 *
 * The fixture extends crouton-bookings (+ maps, charts) so list_layout_blocks
 * names the eight bookings layout blocks next to crouton-layout's three (#5986).
 */
import { test, expect } from '@playwright/test'
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { FIXTURE } from './helpers'

const run = promisify(execFile)
const ROOT = join(__dirname, '..')

interface SignedIn { url: string, token: string, team: string, pages: Array<{ id: string, title: string, slug: string }> }
interface ToolAnswer { isError: boolean, text: string, data: unknown }

const SEED = [
  { title: 'About us', slug: 'about-us', markdown: 'We make things.' },
  { title: 'Contact', slug: 'contact', markdown: 'Write to us.' }
]

let rpcId = 0
/** One `tools/call` to the connector; the answer as JSON (plain or an SSE `data:` line). */
async function call(url: string, token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', 'authorization': `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } })
  })
  const raw = await res.text()
  expect(res.status, `${name}: ${raw.slice(0, 300)}`).toBe(200)
  const line = raw.trimStart().startsWith('{') ? raw : raw.split('\n').find(l => l.startsWith('data:'))?.slice(5)
  const result = JSON.parse(line ?? '{}').result
  const text = (result?.content ?? []).map((c: { text: string }) => c.text).join('\n')
  let data: unknown = text
  try { data = JSON.parse(text) } catch { /* plain text */ }
  return { isError: !!result?.isError, text, data }
}

// Only the with-page-tools fixture serves the page tools; other fixtures don't register this suite
// (same shape as mcp-oauth.smoke.spec.ts — no skipped tests).
test.describe(FIXTURE === 'with-page-tools' ? 'Page tools (#5945)' : 'Page tools (not this fixture)', () => {
  if (FIXTURE !== 'with-page-tools') return
  test.describe.configure({ mode: 'serial' })

  let site: SignedIn

  test('the sign-in script signs in and seeds two pages, no browser', async ({ baseURL }) => {
    const dir = mkdtempSync(join(tmpdir(), 'page-tools-'))
    try {
      const seedFile = join(dir, 'seed.json')
      writeFileSync(seedFile, JSON.stringify(SEED))
      const { stdout } = await run(process.execPath, ['scripts/eval-golden/site-sign-in.mjs', '--base', baseURL!, '--seed', seedFile], {
        cwd: ROOT, timeout: 180000
      })
      site = JSON.parse(stdout.trim().split('\n').pop()!)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    expect(site.url).toBe(`${baseURL!.replace(/\/+$/, '')}/mcp`)
    expect(site.token.length).toBeGreaterThan(20)
    expect(site.pages.map(p => p.slug)).toEqual(SEED.map(s => s.slug))
  })

  test('list_teams names the team; list_pages lists exactly the two seeded pages', async () => {
    const teams = await call(site.url, site.token, 'list_teams')
    expect(teams.isError, teams.text).toBe(false)
    expect((teams.data as Array<{ slug: string }>).map(t => t.slug)).toContain(site.team)

    const pages = await call(site.url, site.token, 'list_pages', { team: site.team })
    expect(pages.isError, pages.text).toBe(false)
    const list = pages.data as Array<{ id: string, translations: Record<string, { slug: string }> }>
    expect(list.map(p => p.translations?.en?.slug).sort()).toEqual(SEED.map(s => s.slug).sort())
    expect(list.map(p => p.id).sort()).toEqual(site.pages.map(p => p.id).sort())
  })

  test('list_layout_blocks lists the eight bookings blocks', async () => {
    const blocks = await call(site.url, site.token, 'list_layout_blocks')
    expect(blocks.isError, blocks.text).toBe(false)
    const ids = (blocks.data as Array<{ id: string }>).map(b => b.id)
    expect(ids).toEqual(expect.arrayContaining([
      'bookings-calendar', 'bookings-calendar-only', 'bookings-list', 'bookings-locations',
      'bookings-filters', 'bookings-create', 'bookings-map', 'bookings-chart'
    ]))
    expect(ids).toEqual(expect.arrayContaining(['collection-list', 'entity-form', 'stats']))
  })

  test('read_page returns blocks; edit_page inserts a paragraph; save_page saves once', async () => {
    const page = site.pages[0]!
    const read = await call(site.url, site.token, 'read_page', { team: site.team, pageId: page.id, locale: 'en' })
    expect(read.isError, read.text).toBe(false)
    const blocks = (read.data as { blocks: unknown[] }).blocks
    expect(Array.isArray(blocks) && blocks.length > 0, read.text).toBe(true)

    const edit = await call(site.url, site.token, 'edit_page', {
      team: site.team, pageId: page.id, locale: 'en', action: 'insert', index: blocks.length, markdown: 'Added by the page tools smoke.'
    })
    expect(edit.isError, edit.text).toBe(false)

    const save = await call(site.url, site.token, 'save_page', { team: site.team, pageId: page.id })
    expect(save.isError, save.text).toBe(false)
    expect((save.data as { saved: string[] }).saved, save.text).toEqual(['en'])

    const again = await call(site.url, site.token, 'save_page', { team: site.team, pageId: page.id })
    expect(again.isError, again.text).toBe(false)
    expect((again.data as { saved: string[] }).saved, again.text).toEqual([])
  })

  test('a request without the token gets 401 with a WWW-Authenticate header', async () => {
    const res = await fetch(site.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: 'list_teams', arguments: {} } })
    })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBeTruthy()
  })
})
