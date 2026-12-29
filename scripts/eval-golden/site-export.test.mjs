// Tests for site-export.mjs — reading the test site's pages back after the model (#5972, epic #5732).
// Run: node --test scripts/eval-golden/site-export.test.mjs
//
// The core runs against a fake `fetch` that answers the page tools the way the real site does
// (shapes observed on a booted fixtures/with-page-tools in the plan run): JSON-RPC over POST /mcp,
// a tool error as HTTP 200 + isError, `list_pages` with title/slug under translations.en.
// The CLI runs as a real process against a refused connection and a missing site file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { countSiteToolCalls, exportSite, runCli } from './site-export.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = join(HERE, 'site-export.mjs')
const TOKEN = 'site-token-abcdefghijklmnop'
const TEAM_ID = 'team-id-5688'
const tmp = () => mkdtempSync(join(tmpdir(), 'site-export-'))
const write = (p, s) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, s) }

const SITE = {
  url: 'http://localhost:3999/mcp',
  token: TOKEN,
  team: 'pt-abc',
  pages: [
    { id: 'p-about', title: 'About', slug: 'about' },
    { id: 'p-contact', title: 'Contact', slug: 'contact' },
  ],
}

/** A fake site: pages by id, which ones have unsaved edits, every call recorded. */
function fakeSite({ unsaved = [], toolError = null, layout = null, addLayout = null } = {}) {
  const calls = []
  const pages = {
    'p-about': { title: 'About', slug: 'about', blocks: [
      { index: 0, type: 'heading', attrs: { level: 1 }, text: 'About   us' },
      { index: 1, type: 'paragraph', attrs: {}, text: 'Fresh bread,\n baked by hand since 2015.' },
    ] },
    'p-contact': { title: 'Contact', slug: 'contact-us', blocks: [
      { index: 0, type: 'heading', attrs: { level: 2 }, text: 'Contact' },
      { index: 1, type: 'paragraph', attrs: {}, text: 'Call us.' },
    ] },
    'p-menu': { title: 'Menu', slug: 'menu', blocks: [] },
  }
  // #6018: a layout block as read_page returns it (tree with breakpoints and buttons, height)
  if (layout) pages['p-contact'].blocks.push({ index: 2, type: 'paneBlock', attrs: { layout, height: 480 }, text: '' })
  const answer = (name, args) => {
    if (toolError === name) return { isError: true, text: 'page not found' }
    if (name === 'add_layout') return addLayout ? addLayout(args) : { text: JSON.stringify({ pageId: args.pageId, warnings: [] }) }
    if (name === 'list_layout_blocks') {
      return { text: JSON.stringify([
        { id: 'bookings-list', name: 'Bookings list', description: 'd', minWidth: 300, minHeight: 0, sizing: null, config: [] },
        { id: 'stats', name: 'Stats', description: '', minHeight: 0, sizing: null, config: [] },
      ]) }
    }
    if (name === 'save_page') return { text: JSON.stringify(unsaved.includes(args.pageId) ? { saved: ['en'] } : { saved: [], note: 'nothing to save' }) }
    if (name === 'read_page') return { text: JSON.stringify({ source: 'live', blocks: pages[args.pageId].blocks }) }
    if (name === 'list_pages') {
      return { text: JSON.stringify(Object.entries(pages).map(([id, p]) => ({ id, pageType: 'page', status: 'draft', parentId: null, translations: { en: { title: p.title, slug: p.slug } } }))) }
    }
    return { isError: true, text: `unknown tool ${name}` }
  }
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers.authorization, name: body.params.name, args: body.params.arguments })
    const a = answer(body.params.name, body.params.arguments)
    const msg = { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: a.text }], ...(a.isError ? { isError: true } : {}) } }
    return new Response(`event: message\ndata: ${JSON.stringify(msg)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { fetch, calls }
}

// covers: T2
test('save_page comes before read_page for every seeded page; every call names the team by id, with the token', async () => {
  const site = fakeSite()
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: site.fetch })
  assert.ok(!out.error, out.error)
  assert.deepEqual(site.calls.map((c) => `${c.name} ${c.args.pageId ?? ''}`.trim()), [
    'save_page p-about', 'read_page p-about', 'save_page p-contact', 'read_page p-contact', 'list_pages',
  ])
  for (const c of site.calls) {
    assert.equal(c.args.team, TEAM_ID)
    assert.equal(c.url, 'http://localhost:3999/mcp')
    assert.equal(c.auth, `Bearer ${TOKEN}`)
  }
  assert.equal(site.calls.find((c) => c.name === 'read_page').args.locale, 'en')
})

// covers: T2
test('saved: ["en"] → unsavedAtEnd true, saved: [] → false', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ unsaved: ['p-contact'] }).fetch })
  assert.equal(out.pages.find((p) => p.slug === 'about').unsavedAtEnd, false)
  assert.equal(out.pages.find((p) => p.slug === 'contact-us').unsavedAtEnd, true)
})

// covers: T2
test('blocks keep order and heading level, and whitespace is collapsed', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite().fetch })
  assert.deepEqual(out.pages[0].blocks, [
    { type: 'heading', level: 1, text: 'About us' },
    { type: 'paragraph', text: 'Fresh bread, baked by hand since 2015.' },
  ])
  assert.deepEqual(out.pages[1].blocks[0], { type: 'heading', level: 2, text: 'Contact' })
})

// covers: T2
test('title and slug come from list_pages (a renamed slug shows); an unseeded page is extra', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite().fetch })
  assert.deepEqual(out.pages.map((p) => [p.slug, p.title]), [['about', 'About'], ['contact-us', 'Contact'], ['menu', 'Menu']])
  assert.deepEqual(out.pages[2], { slug: 'menu', title: 'Menu', extra: true })
  assert.equal(out.toolCalls, null, 'no session dir → null')
})

// covers: T2
test('the output holds no token, no page id, no team id or slug', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite().fetch })
  const text = JSON.stringify(out)
  for (const s of [TOKEN, TEAM_ID, 'pt-abc', 'p-about', 'p-contact']) assert.ok(!text.includes(s), `output holds ${s}`)
})

// covers: T2
test('an isError answer (HTTP 200) gives { error } naming the step', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ toolError: 'read_page' }).fetch })
  assert.deepEqual(Object.keys(out), ['error'])
  assert.match(out.error, /^read_page about: tool error: page not found/)
})

// covers: T2
test('a site file without pages, or no team id, gives a sign-in error', async () => {
  assert.match((await exportSite({ token: TOKEN, siteJson: {}, teamId: TEAM_ID, fetch: fakeSite().fetch })).error, /^sign-in: /)
  assert.match((await exportSite({ token: TOKEN, siteJson: SITE, teamId: '', fetch: fakeSite().fetch })).error, /^sign-in: /)
})

// covers: T2
test('runCli: a missing site file gives { error: "sign-in: …" }; the token from SITE_TOKEN is used', async () => {
  const d = tmp()
  const miss = await runCli(['--site-file', join(d, 'nope.json'), '--team-id', TEAM_ID, '--out', join(d, 'o.json')], {})
  assert.match(miss.result.error, /^sign-in: /)
  write(join(d, 'site.json'), JSON.stringify({ ...SITE, token: 'other-token-zzzzzzzzzz' }))
  const site = fakeSite()
  const ok = await runCli(['--site-file', join(d, 'site.json'), '--team-id', TEAM_ID], { SITE_TOKEN: TOKEN }, site.fetch)
  assert.ok(!ok.result.error, ok.result.error)
  assert.ok(site.calls.every((c) => c.auth === `Bearer ${TOKEN}`))
})

// covers: T2 — the real CLI process: missing site file and a refused connection both write the file and exit 0
test('CLI: a missing site file and a refused connection write { error } and exit 0', () => {
  const d = tmp()
  const out1 = join(d, 'a', 'pages.json')
  const r1 = spawnSync(process.execPath, [CLI, '--site-file', join(d, 'nope.json'), '--team-id', TEAM_ID, '--out', out1], { encoding: 'utf8' })
  assert.equal(r1.status, 0, r1.stderr)
  assert.match(JSON.parse(readFileSync(out1, 'utf8')).error, /^sign-in: /)

  write(join(d, 'site.json'), JSON.stringify({ ...SITE, url: 'http://127.0.0.1:9/mcp' })) // port 9: nothing listens
  const out2 = join(d, 'b', 'pages.json')
  const r2 = spawnSync(process.execPath, [CLI, '--site-file', join(d, 'site.json'), '--team-id', TEAM_ID, '--out', out2], { encoding: 'utf8', env: { ...process.env, SITE_TOKEN: TOKEN } })
  assert.equal(r2.status, 0, r2.stderr)
  const text = readFileSync(out2, 'utf8')
  assert.match(JSON.parse(text).error, /^save_page about: /)
  assert.ok(!text.includes(TOKEN) && !r2.stdout.includes(TOKEN))
})

// covers: T2
test('toolCalls counts site_* and *__site_* toolCall items in a session dir', () => {
  const d = tmp()
  const rec = (names) => JSON.stringify({ type: 'message', message: { role: 'assistant', content: names.map((name) => ({ type: 'toolCall', name, arguments: {} })) } })
  write(join(d, 'a.jsonl'), [rec(['site_read_page', 'site_edit_page']), 'not json', '', rec(['bash'])].join('\n'))
  write(join(d, 'sub', 'b.jsonl'), [rec(['mcp__custom-tools__site_save_page']), JSON.stringify({ type: 'message', message: { content: [{ type: 'text', text: 'site_x' }] } })].join('\n'))
  write(join(d, 'c.txt'), rec(['site_list_pages']))
  assert.equal(countSiteToolCalls(d), 3)
  assert.equal(countSiteToolCalls(tmp()), 0)
  assert.equal(countSiteToolCalls(undefined), null)
})

// ── layout tasks (#6018) ──
const LAYOUT = {
  root: { type: 'split', direction: 'horizontal', children: [{ type: 'leaf', blockId: 'bookings-list', id: 'l1' }, { type: 'leaf', blockId: 'stats' }] },
  breakpoints: [{ minWidth: 0, root: { type: 'leaf', blockId: 'stats' }, buttons: ['l1'] }],
}

// covers: T2
test('a page-edit export (no layout block) is byte-equal to today\'s, with no siteBlocks and no add_layout call', async () => {
  const site = fakeSite({ unsaved: ['p-contact'] })
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: site.fetch })
  assert.equal(JSON.stringify(out, null, 2) + '\n', readFileSync(join(HERE, 'fixtures', 'page-edit-export.json'), 'utf8'))
  assert.ok(!('siteBlocks' in out))
  assert.ok(!site.calls.some((c) => c.name === 'add_layout' || c.name === 'list_layout_blocks'))
})

// covers: T2
test('a layout block keeps attrs.layout + attrs.height whole; a paragraph is still { type, text }', async () => {
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ layout: LAYOUT }).fetch })
  const contact = out.pages.find((p) => p.title === 'Contact')
  assert.deepEqual(contact.blocks[1], { type: 'paragraph', text: 'Call us.' })
  const { check, ...pane } = contact.blocks[2]
  assert.deepEqual(pane, { type: 'paneBlock', text: '', attrs: { layout: LAYOUT, height: 480 } })
  assert.deepEqual(check, { warnings: [], notes: [] })
})

// covers: T2
test('the second add_layout runs after list_pages, on the same page with index = its block count and locale en; then list_layout_blocks', async () => {
  const site = fakeSite({ layout: LAYOUT })
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: site.fetch })
  assert.deepEqual(site.calls.map((c) => c.name), ['save_page', 'read_page', 'save_page', 'read_page', 'list_pages', 'add_layout', 'list_layout_blocks'])
  const add = site.calls.find((c) => c.name === 'add_layout').args
  assert.deepEqual(add, { team: TEAM_ID, pageId: 'p-contact', locale: 'en', index: 3, layout: LAYOUT })
  // the extra block is never in the export: pages were read before
  assert.equal(out.pages.find((p) => p.title === 'Contact').blocks.length, 3)
  assert.deepEqual(out.siteBlocks, [{ id: 'bookings-list', name: 'Bookings list', minWidth: 300 }, { id: 'stats', name: 'Stats', minWidth: 0 }])
})

// covers: T2
test('warnings and notes are stored on the block; an answer without notes is notes: []', async () => {
  const notes = ['at 375px these go below each other: Bookings list / Stats']
  const withNotes = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ layout: LAYOUT, addLayout: () => ({ text: JSON.stringify({ warnings: ['x is not in this layout — the page ignores it'], notes }) }) }).fetch })
  assert.deepEqual(withNotes.pages[1].blocks[2].check, { warnings: ['x is not in this layout — the page ignores it'], notes })
  const without = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ layout: LAYOUT }).fetch })
  assert.deepEqual(without.pages[1].blocks[2].check.notes, [])
})

// covers: T2
test('a refused layout is check.refused, another failure check.error; the export goes on', async () => {
  const refused = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ layout: LAYOUT, addLayout: () => ({ isError: true, text: 'layout refused: unknown block x' }) }).fetch })
  assert.ok(!refused.error, refused.error)
  assert.deepEqual(refused.pages[1].blocks[2].check, { refused: 'layout refused: unknown block x', warnings: [], notes: [] })
  assert.ok(Array.isArray(refused.siteBlocks))
  const failed = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, fetch: fakeSite({ layout: LAYOUT, addLayout: () => ({ isError: true, text: 'page not found' }) }).fetch })
  assert.ok(!failed.error, failed.error)
  assert.deepEqual(failed.pages[1].blocks[2].check, { error: 'tool error: page not found', warnings: [], notes: [] })
})

// covers: T2
test('a layout export holds no token, no page id, no team id or slug', async () => {
  const d = tmp()
  write(join(d, 'site.json'), JSON.stringify(SITE))
  const { result } = await runCli(['--site-file', join(d, 'site.json'), '--team-id', TEAM_ID], { SITE_TOKEN: TOKEN }, fakeSite({ layout: LAYOUT }).fetch)
  const text = JSON.stringify(result)
  assert.ok(result.siteBlocks)
  for (const s of [TOKEN, TEAM_ID, 'pt-abc', 'p-about', 'p-contact']) assert.ok(!text.includes(s), `output holds ${s}`)
})

// covers: T2
test('exportSite reports toolCalls from the session dir', async () => {
  const d = tmp()
  write(join(d, 's.jsonl'), JSON.stringify({ message: { content: [{ type: 'toolCall', name: 'site_save_page' }] } }))
  const out = await exportSite({ token: TOKEN, siteJson: SITE, teamId: TEAM_ID, sessionDir: d, fetch: fakeSite().fetch })
  assert.equal(out.toolCalls, 1)
})
