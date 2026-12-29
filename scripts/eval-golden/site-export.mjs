#!/usr/bin/env node
// site-export.mjs — read the test site's pages back after the model's turn (#5972, epic #5732).
//
// The `page-edit` task gives a model a fresh test site and only its page tools. When the model is
// done, the work job runs this script on the same machine: for every seeded page it asks
// `save_page` whether anything was left unsaved (`saved: [...]` names the locales it had to save),
// then reads the page with `read_page`, and lists the site's pages with `list_pages`. The score job
// compares the result with the answer key (tasks.mjs `page-edit`); it never sees the site.
//
// The layout tasks (#6018): a layout block (`paneBlock`) keeps `attrs: { layout, height }`. After the
// reads and `list_pages`, each layout block on a seeded page is sent to `add_layout` once more (same
// tree, same page, `index` = the page's block count) and the answer is stored on the block as
// `check: { refused?, error?, warnings, notes }`; then `list_layout_blocks` gives the top-level
// `siteBlocks: [{ id, name, minWidth }]`. Neither call happens without a layout block, so a
// page-edit export is unchanged.
//
// Output (`--out`, always written, exit 0 even on failure so the score job reads the reason):
//   { "toolCalls": <n|null>, "pages": [{ "slug", "title", "unsavedAtEnd", "blocks": [...] } |
//                                        { "slug", "title", "extra": true }] }
//   or { "error": "<step>: <message>" }
// No token, no page or team id, no team slug: the file is uploaded.
//
// `toolCalls` counts the model's page-tool calls in its pi session record (`--session-dir`):
// every `{ type: "toolCall" }` item whose name starts with `site_` (pi-mcp-adapter) or holds
// `__site_` (the Claude bridge's naming). Without `--session-dir` (no model ran) it is null.
// (The same record shape loop-station's skill-loads.mjs toolCallsFromSession reads; not imported
// because the work job stashes this script flat next to dispatch.mjs, away from .claude/.)
//
// Node built-ins only: the model's job runs it from a stash on a plain runner.
//
//   SITE_TOKEN=… node scripts/eval-golden/site-export.mjs --site-file site.json --team-id <id> \
//     [--session-dir <pi-session>] --out site-out/pages.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { callTool } from './site-sign-in.mjs'
import { filesUnder } from './dispatch.mjs'

const collapse = (t) => String(t ?? '').replace(/\s+/g, ' ').trim()

/** One `read_page` block as the check compares it. A layout block keeps its tree (with breakpoints) and height (#6018). */
export function exportBlock(b) {
  const text = collapse(b?.text)
  if (b?.type === 'heading') return { type: 'heading', level: Number(b?.attrs?.level ?? b?.level), text }
  if (b?.type === 'paneBlock') return { type: 'paneBlock', text, attrs: { layout: b?.attrs?.layout, height: b?.attrs?.height } }
  return { type: String(b?.type ?? ''), text }
}

/** A thrown tool error as the check records it: `refused` for the site's `layout refused:`, else `error`. */
function checkError(e, step) {
  let msg = String(e?.message ?? e)
  if (msg.startsWith(`${step}: `)) msg = msg.slice(step.length + 2)
  const bare = msg.startsWith('tool error: ') ? msg.slice('tool error: '.length) : msg
  return bare.startsWith('layout refused:') ? { refused: bare, warnings: [], notes: [] } : { error: msg, warnings: [], notes: [] }
}

/**
 * The layout tasks (#6018): for each layout block on a seeded page, ask the site's own check about it by
 * adding the same tree once more at the end of that page (the site is thrown away after the export, and
 * the pages were read before, so the extra block is not in the export). A failed call is recorded, never thrown.
 * Returns true when any seeded page held a layout block.
 */
async function checkLayouts(siteJson, seeded, team, call) {
  let any = false
  for (const p of siteJson.pages) {
    const blocks = seeded.get(p.id).blocks
    for (const b of blocks.filter((x) => x.type === 'paneBlock')) {
      any = true
      if (b.attrs.layout) b.check = await checkOne(call, { team, pageId: p.id, locale: 'en', index: blocks.length, layout: b.attrs.layout }, `add_layout ${p.slug}`)
    }
  }
  return any
}

/** One `add_layout` call as `{ warnings, notes }`, or the recorded failure. */
async function checkOne(call, args, step) {
  try {
    const r = await call('add_layout', args, step)
    return { warnings: r?.warnings, notes: Array.isArray(r?.notes) ? r.notes : [] }
  } catch (e) {
    return checkError(e, step)
  }
}

/** Is this tool name one of the site's page tools, as pi or the bridge records it? */
export const isSiteTool = (name) => typeof name === 'string' && (name.startsWith('site_') || name.includes('__site_'))

/** Page-tool calls in one session-record line; 0 for a blank or bad line. */
function siteCallsInLine(line) {
  let rec
  try { rec = JSON.parse(line) } catch { return 0 }
  const content = rec?.message?.content
  return Array.isArray(content) ? content.filter((c) => c?.type === 'toolCall' && isSiteTool(c.name)).length : 0
}

const readQuiet = (f) => {
  try { return readFileSync(f, 'utf8') } catch { return '' }
}

/** The model's page-tool calls in a pi session dir; null without a dir. */
export function countSiteToolCalls(sessionDir) {
  if (!sessionDir) return null
  let n = 0
  for (const f of filesUnder(sessionDir, (name) => name.endsWith('.jsonl'))) {
    for (const line of readQuiet(f).split('\n')) n += siteCallsInLine(line)
  }
  return n
}

/**
 * Read the site back. Every call names the team by id (a model may rename the slug).
 * Returns `{ toolCalls, pages }` or `{ error }`; never throws.
 */
/** A list answer: the array itself, or the array under `key`. */
const listOf = (answer, key) => (Array.isArray(answer) ? answer : (answer?.[key] || []))

/** save_page then read_page for each seeded page: page id → `{ unsavedAtEnd, blocks }`. */
async function readSeeded(siteJson, team, call, at) {
  const seeded = new Map()
  for (const p of siteJson.pages) {
    const saved = await call('save_page', { team, pageId: p.id }, at(`save_page ${p.slug}`))
    const read = await call('read_page', { team, pageId: p.id, locale: 'en' }, at(`read_page ${p.slug}`))
    seeded.set(p.id, {
      unsavedAtEnd: Array.isArray(saved?.saved) && saved.saved.length > 0,
      blocks: listOf(read, 'blocks').map(exportBlock),
    })
  }
  return seeded
}

/** One `list_pages` row: title and slug from translations.en, the seeded read or `extra`. */
function pageRow(p, seeded) {
  const en = p?.translations?.en || {}
  const row = { slug: en.slug ?? null, title: en.title ?? null }
  const s = seeded.get(p.id)
  return s ? { ...row, ...s } : { ...row, extra: true }
}

/** The site's layout blocks as the check needs them. */
const siteBlockRow = (b) => ({ id: b?.id, name: b?.name, minWidth: Number(b?.minWidth) || 0 })

export async function exportSite({ base, token, siteJson, teamId, sessionDir, fetch: fetchImpl = globalThis.fetch }) {
  if (!siteJson || !Array.isArray(siteJson.pages)) return { error: 'sign-in: the site file has no pages' }
  if (!teamId) return { error: 'sign-in: no team id' }
  const root = String(base || String(siteJson.url || '').replace(/\/mcp\/?$/, '')).replace(/\/+$/, '')
  const team = teamId
  const call = (name, args, step) => callTool(root, token, name, args, fetchImpl, step)
  let step = 'export'
  const at = (s) => (step = s)
  try {
    const seeded = await readSeeded(siteJson, team, call, at)
    const pages = listOf(await call('list_pages', { team }, at('list_pages')), 'pages').map((p) => pageRow(p, seeded))
    // job 2 only: a page-edit export (no layout block) stays exactly as before
    at('add_layout')
    if (!(await checkLayouts(siteJson, seeded, team, call))) return { toolCalls: countSiteToolCalls(sessionDir), pages }
    const reg = await call('list_layout_blocks', {}, at('list_layout_blocks'))
    return { toolCalls: countSiteToolCalls(sessionDir), pages, siteBlocks: listOf(reg, 'blocks').map(siteBlockRow) }
  } catch (e) {
    const msg = String(e?.message ?? e)
    return { error: msg.startsWith(`${step}:`) ? msg : `${step}: ${msg}` }
  }
}

/** The CLI's core: never throws, always returns the object to write. */
export async function runCli(argv, env = process.env, fetchImpl = globalThis.fetch) {
  const { values } = parseArgs({
    args: argv,
    options: { 'site-file': { type: 'string' }, 'team-id': { type: 'string' }, 'session-dir': { type: 'string' }, out: { type: 'string' } },
  })
  let siteJson
  try {
    if (!values['site-file']) throw new Error('no --site-file')
    siteJson = JSON.parse(readFileSync(values['site-file'], 'utf8'))
  } catch (e) {
    return { out: values.out, result: { error: `sign-in: ${e?.message ?? e}` } }
  }
  const token = env.SITE_TOKEN || siteJson?.token
  const result = await exportSite({ token, siteJson, teamId: values['team-id'], sessionDir: values['session-dir'], fetch: fetchImpl })
  // the token never reaches the uploaded file, even inside an error message
  const text = JSON.stringify(result)
  const clean = token && text.includes(token) ? JSON.parse(text.split(token).join('[REDACTED:SITE_TOKEN]')) : result
  return { out: values.out, result: clean }
}

async function main() {
  let out, result
  try {
    ({ out, result } = await runCli(process.argv.slice(2)))
  } catch (e) {
    result = { error: `export: ${e?.message ?? e}` }
  }
  const path = out || 'site-out/pages.json'
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(result, null, 2) + '\n')
  if (result.error) console.log(`site-export: ${result.error}`)
  else console.log(`site-export: ${result.pages.length} page(s), ${result.toolCalls ?? 'no'} page-tool call(s) by the model`)
  process.exit(0)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
