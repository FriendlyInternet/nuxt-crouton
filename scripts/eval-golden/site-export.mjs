#!/usr/bin/env node
// site-export.mjs — read the test site's pages back after the model's turn (#5972, epic #5732).
//
// The `page-edit` task gives a model a fresh test site and only its page tools. When the model is
// done, the work job runs this script on the same machine: for every seeded page it asks
// `save_page` whether anything was left unsaved (`saved: [...]` names the locales it had to save),
// then reads the page with `read_page`, and lists the site's pages with `list_pages`. The score job
// compares the result with the answer key (tasks.mjs `page-edit`); it never sees the site.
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

/** One `read_page` block as the check compares it. */
export function exportBlock(b) {
  const text = collapse(b?.text)
  if (b?.type === 'heading') return { type: 'heading', level: Number(b?.attrs?.level ?? b?.level), text }
  return { type: String(b?.type ?? ''), text }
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
export async function exportSite({ base, token, siteJson, teamId, sessionDir, fetch: fetchImpl = globalThis.fetch }) {
  if (!siteJson || !Array.isArray(siteJson.pages)) return { error: 'sign-in: the site file has no pages' }
  if (!teamId) return { error: 'sign-in: no team id' }
  if (!base) base = String(siteJson.url || '').replace(/\/mcp\/?$/, '')
  base = String(base).replace(/\/+$/, '')
  const team = teamId
  const call = (name, args, step) => callTool(base, token, name, args, fetchImpl, step)
  let step = 'export'
  try {
    const seeded = new Map()
    for (const p of siteJson.pages) {
      step = `save_page ${p.slug}`
      const saved = await call('save_page', { team, pageId: p.id }, step)
      step = `read_page ${p.slug}`
      const read = await call('read_page', { team, pageId: p.id, locale: 'en' }, step)
      seeded.set(p.id, {
        unsavedAtEnd: Array.isArray(saved?.saved) && saved.saved.length > 0,
        blocks: (Array.isArray(read?.blocks) ? read.blocks : []).map(exportBlock),
      })
    }
    step = 'list_pages'
    const list = await call('list_pages', { team }, step)
    const pages = (Array.isArray(list) ? list : (list?.pages || [])).map((p) => {
      const en = p?.translations?.en || {}
      const row = { slug: en.slug ?? null, title: en.title ?? null }
      const s = seeded.get(p.id)
      return s ? { ...row, ...s } : { ...row, extra: true }
    })
    return { toolCalls: countSiteToolCalls(sessionDir), pages }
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
