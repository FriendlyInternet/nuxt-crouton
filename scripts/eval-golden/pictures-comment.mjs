#!/usr/bin/env node
// pictures-comment.mjs — the layout pictures of 2–4 finished model-test runs, side by side under
// letters, in one comment on epic #5732 (#6055). Run by .github/workflows/eval-golden-pictures.yml.
//
// Rule: nothing that is published or posted names a candidate, a model or a run. The comment and the
// published file names carry letters only; which letter is which run is written to the step summary.
// No model runs here and no model key is read: the pictures are data (PNG signature, size, name).
//
//   node scripts/eval-golden/pictures-comment.mjs accept --runs 101,202 --run-index 1 --in in --out pub/pictures [--dry-run]
//   node scripts/eval-golden/pictures-comment.mjs keep-old --key issue5732
//   node scripts/eval-golden/pictures-comment.mjs post --plan pub/pictures-plan.json --sha <sha> --issue 5732
//
// `accept` reads in/<id>/eval-golden-summary/eval-golden-summary.json and in/<id>/shots-*/ (one folder
// per `gh run download`), copies each accepted picture to <out>/<task>-<width>-<letter>.png and writes
// <out>/../pictures-plan.json (outside the publish folder, so the key is never published).
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { SHOT_NAME, shotName, widthsFor } from './site-shots.mjs'
import { PICTURE_TASKS } from './tasks.mjs'
import { rawImageUrl } from '../lib/review-captures.mjs'
import { waitingFetch } from '../lib/github-fetch.mjs'

export const WORKFLOW_PATH = '.github/workflows/eval-golden.yml'
export const MAX_BYTES = 5 * 1024 * 1024
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** The row reason dispatch.mjs writes when the model never started (MODEL_NOT_RUN there; a test keeps them equal). */
export const MODEL_NOT_RUN = 'the model did not run'
export const EPIC = 5732
export const CAPTURE_KEY = `issue${EPIC}`
const LETTERS = 'ABCD'
const WIDTH_LABEL = { 390: 'phone 390', 768: 'tablet 768', 1280: 'laptop 1280' }
const ZERO_SHA = '0'.repeat(40)

/** Whether one source run may be shown. Checks in a fixed order; the first failing one is the reason. */
export function acceptRun({ meta, summary, hasShots, repo }) {
  if (meta?.path !== WORKFLOW_PATH) return { ok: false, why: 'not a Model test set run' }
  if (meta.head_branch !== 'main') return { ok: false, why: 'not started on main' }
  if (meta.head_repository?.full_name !== repo) return { ok: false, why: 'started from another repo' }
  if (meta.status !== 'completed') return { ok: false, why: 'not finished' }
  if (/· model skipped$/.test(String(meta.display_title ?? ''))) return { ok: false, why: 'the model was skipped' }
  if (!summary) return { ok: false, why: 'no summary upload (expired?)' }
  if (!hasShots) return { ok: false, why: 'no pictures upload (expired, or ran before #6042)' }
  return { ok: true }
}

/** The first pair of runs with the same summary `model` (not candidate): `{ a, b, model }`, or null. Input: [[id, summary]]. */
export function sameModel(summaries) {
  const seen = new Map()
  for (const [id, s] of summaries) {
    const m = s?.model
    if (!m) continue
    if (seen.has(m)) return { a: seen.get(m), b: id, model: m }
    seen.set(m, id)
  }
  return null
}

/** Whether a downloaded file is a picture this comparison shows: the exact name for this run index, a PNG, ≤ 5 MB. */
export function acceptFile(name, buf, runIndex) {
  const named = Object.keys(PICTURE_TASKS).some(task => widthsFor(task).some(w => name === shotName(task, runIndex, w)))
  if (!named || !SHOT_NAME.test(name)) return false
  if (!Buffer.isBuffer(buf) || buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false
  return buf.length <= MAX_BYTES
}

/** Map(id → letter): the same set of ids always gives the same letters, whatever order they come in. */
export function letters(ids) {
  const sorted = [...new Set(ids.map(String))].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0))
  const S = sorted.join(',')
  const hash = id => createHash('sha256').update(`${S}|${id}`).digest('hex')
  const order = [...sorted].sort((a, b) => (hash(a) < hash(b) ? -1 : 1))
  return new Map(order.map((id, i) => [id, LETTERS[i]]))
}

/** The published file name of one picture: letters only, never a candidate or run. */
export function pubName(task, width, letter) {
  return `${task}-${width}-${letter}.png`
}

/** The comment body. Receives letters, cells and the commit sha only — never a candidate, model or run id. */
export function renderBody({ repo, sha, letters: ls, cells }) {
  const out = [
    '> 🤖 **pi.dev harness** · Model test pictures (CI) · _blind comparison, epic #5732_',
    '',
    '👀 **Review** — layouts side by side, model names hidden. @pmcp',
    '**Needs:** look, and tell the cyan chat which letter you prefer; no reply here',
    '',
    '<details><summary>The pictures</summary>',
    '',
  ]
  for (const task of Object.keys(PICTURE_TASKS)) {
    const t = PICTURE_TASKS[task]
    out.push(`#### ${t.title}`, '', `> ${t.goal}`, '', '<table>')
    out.push(`<tr><th></th>${ls.map(l => `<th>${l}</th>`).join('')}</tr>`)
    for (const w of widthsFor(task)) {
      const row = cells?.[task]?.[w] ?? {}
      const tds = ls.map((l) => {
        const file = row[l]
        return file ? `<td><img width="260" src="${rawImageUrl({ repo, sha, file })}"></td>` : '<td>no picture</td>'
      })
      out.push(`<tr><td>${WIDTH_LABEL[w] ?? String(w)}</td>${tds.join('')}</tr>`)
    }
    out.push('</table>', '')
  }
  out.push('</details>', '')
  return out.join('\n')
}

/** The key (letter → candidate, model, run id) for this run's step summary only. */
export function renderKey({ letters: map, byId }) {
  const rows = [...map].sort((a, b) => (a[1] < b[1] ? -1 : 1))
    .map(([id, l]) => `| ${l} | ${byId?.[id]?.candidate ?? '?'} | ${byId?.[id]?.model ?? '?'} | ${id} |`)
  return ['### Model test pictures — the key', '', '| letter | candidate | model | run id |', '|---|---|---|---|', ...rows, ''].join('\n')
}

// ── CLI ──────────────────────────────────────────────────────────────────────
function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function shotDirs(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(d => d.startsWith('shots-') && statSync(join(dir, d)).isDirectory()).map(d => join(dir, d))
}

async function api(method, path, body, { repo, env, fetchImpl }) {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN
  const res = await waitingFetch(`https://api.github.com/repos/${repo}/${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }, fetchImpl ? { fetchImpl, env } : { env })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

const fakeMeta = repo => ({ path: WORKFLOW_PATH, head_branch: 'main', head_repository: { full_name: repo }, status: 'completed', conclusion: 'success', display_title: 'eval-golden · dry run' })

/** The accept inputs, or `{ error }` with one plain line. */
export function acceptInputs(v) {
  const ids = [...new Set(String(v.runs ?? '').split(',').map(s => s.trim()).filter(Boolean))]
  const runIndex = Number(v['run-index'] ?? 1)
  if (ids.length < 2 || ids.length > 4 || !ids.every(id => /^\d+$/.test(id))) return { error: 'give 2 to 4 different run numbers, comma-separated' }
  if (!Number.isInteger(runIndex) || runIndex < 1) return { error: 'run index must be 1 or more' }
  if (!v.in || !v.out) return { error: 'usage: accept --runs <csv> --run-index N --in <dir> --out <dir> [--dry-run]' }
  return { ids, runIndex }
}

async function runMeta(id, dryRun, ctx) {
  if (dryRun) return fakeMeta(ctx.repo)
  const r = await api('GET', `actions/runs/${id}`, null, ctx)
  return r.status === 200 ? r.json : null
}

/** `[[id, summary]]` for accepted runs, or `{ error }` naming the first refused run. */
async function checkRuns(ids, v, ctx) {
  const summaries = []
  for (const id of ids) {
    const meta = await runMeta(id, v['dry-run'], ctx)
    const summary = readJson(join(v.in, id, 'eval-golden-summary', 'eval-golden-summary.json'))
    const verdict = acceptRun({ id, meta, summary, hasShots: shotDirs(join(v.in, id)).length > 0, repo: ctx.repo })
    if (!verdict.ok) return { error: `run ${id} refused: ${verdict.why}` }
    summaries.push([id, summary])
  }
  const clash = sameModel(summaries)
  if (clash) return { error: `run ${clash.b} refused: same model as run ${clash.a}` }
  return { summaries }
}

function emptyCells(ls) {
  const cells = {}
  for (const task of Object.keys(PICTURE_TASKS)) {
    cells[task] = {}
    for (const w of widthsFor(task)) cells[task][w] = Object.fromEntries(ls.map(l => [l, null]))
  }
  return cells
}

/** Task and width of an accepted picture name, or null when that task's model did not run. */
function placeOf(name, runIndex, notRun) {
  const task = Object.keys(PICTURE_TASKS).find(t => name.startsWith(`${t}-${runIndex}-`))
  if (notRun.has(task)) return null
  return { task, width: Number(name.slice(`${task}-${runIndex}-`.length, -'.png'.length)) }
}

/** Copy one run's accepted pictures to <out> under its letter; returns { accepted, ignored }. */
function collectRun({ dir: inDir, summary, letter, runIndex, out, cells }) {
  const notRun = new Set((summary.rows ?? []).filter(r => Number(r.run) === runIndex && r.reason === MODEL_NOT_RUN).map(r => r.task))
  let accepted = 0
  let ignored = 0
  for (const dir of shotDirs(inDir)) {
    for (const name of readdirSync(dir)) {
      const file = join(dir, name)
      const buf = statSync(file).isFile() ? readFileSync(file) : null
      const place = buf && acceptFile(name, buf, runIndex) ? placeOf(name, runIndex, notRun) : null
      if (!place) { ignored++; continue }
      const pub = pubName(place.task, place.width, letter)
      copyFileSync(file, join(out, pub))
      cells[place.task][place.width][letter] = pub
      accepted++
    }
  }
  return { accepted, ignored }
}

async function acceptCli(v, ctx) {
  const { log, repo } = ctx
  const input = acceptInputs(v)
  if (input.error) { log(input.error); return 1 }
  const { ids, runIndex } = input
  const checked = await checkRuns(ids, v, ctx)
  if (checked.error) { log(checked.error); return 1 }
  const { summaries } = checked

  const map = letters(ids)
  const ls = [...map.values()].sort()
  const cells = emptyCells(ls)
  mkdirSync(v.out, { recursive: true })
  let accepted = 0
  let ignored = 0
  for (const [id, summary] of summaries) {
    const n = collectRun({ dir: join(v.in, id), summary, letter: map.get(id), runIndex, out: v.out, cells })
    accepted += n.accepted
    ignored += n.ignored
  }
  log(`accepted ${accepted} picture(s), ignored ${ignored} file(s)`)
  if (!accepted) { log(`no pictures for run index ${runIndex}`); return 1 }

  const byId = Object.fromEntries(summaries.map(([id, s]) => [id, { candidate: s.candidate ?? null, model: s.model ?? null }]))
  const plan = { letters: ls, cells, key: { letters: [...map], byId } }
  writeFileSync(join(dirname(resolve(v.out)), 'pictures-plan.json'), JSON.stringify(plan, null, 2) + '\n')
  if (v['dry-run']) {
    console.log(renderBody({ repo, sha: ZERO_SHA, letters: ls, cells }))
    console.log(renderKey({ letters: map, byId }))
  }
  return 0
}

async function keepOldCli(v, ctx) {
  const key = v.key || CAPTURE_KEY
  if (!/^issue\d+$/.test(key)) { ctx.log(`invalid key ${key}`); return 1 }
  const got = await api('GET', `git/ref/review-captures/${key}`, null, ctx)
  if (got.status === 404) { ctx.log('first comparison, nothing to keep'); return 0 }
  const sha = got.json?.object?.sha
  if (got.status !== 200 || !/^[0-9a-f]{40}$/.test(String(sha))) { ctx.log(`reading refs/review-captures/${key} answered ${got.status}`); return 1 }
  const ref = `refs/review-captures/${key}-${sha.slice(0, 12)}`
  const made = await api('POST', 'git/refs', { ref, sha }, ctx)
  if (made.status === 201) { ctx.log(`kept ${ref}`); return 0 }
  if (made.status === 422 && /Reference already exists/i.test(String(made.json?.message ?? ''))) { ctx.log(`${ref} already kept`); return 0 }
  ctx.log(`keeping ${ref} answered ${made.status} ${made.json?.message ?? ''}`)
  return 1
}

async function postCli(v, ctx) {
  const plan = readJson(v.plan ?? '')
  if (!plan || !/^[0-9a-f]{40}$/.test(String(v.sha ?? ''))) { ctx.log('usage: post --plan <file> --sha <40-hex sha> --issue 5732'); return 1 }
  const issue = Number(v.issue ?? EPIC)
  const body = renderBody({ repo: ctx.repo, sha: v.sha, letters: plan.letters, cells: plan.cells })
  const r = await api('POST', `issues/${issue}/comments`, { body }, ctx)
  if (!Number.isFinite(r.json?.id)) { ctx.log(`posting the comment answered ${r.status} with no comment id`); return 1 }
  console.log(`comment=${r.json.id}`)
  const key = renderKey({ letters: new Map(plan.key?.letters ?? []), byId: plan.key?.byId })
  if (ctx.env.GITHUB_STEP_SUMMARY) appendFileSync(ctx.env.GITHUB_STEP_SUMMARY, key + '\n')
  else console.log(key)
  return 0
}

export async function main(argv, { env = process.env, fetchImpl, log = m => console.error(m) } = {}) {
  const [cmd, ...rest] = argv
  const { values } = parseArgs({
    args: rest,
    strict: false,
    options: {
      'runs': { type: 'string' }, 'run-index': { type: 'string' }, 'in': { type: 'string' }, 'out': { type: 'string' },
      'dry-run': { type: 'boolean' }, 'key': { type: 'string' }, 'plan': { type: 'string' }, 'sha': { type: 'string' }, 'issue': { type: 'string' },
    },
  })
  const ctx = { env, fetchImpl, log, repo: env.GITHUB_REPOSITORY || 'FriendlyInternet/nuxt-crouton' }
  if (cmd === 'accept') return acceptCli(values, ctx)
  if (cmd === 'keep-old') return keepOldCli(values, ctx)
  if (cmd === 'post') return postCli(values, ctx)
  log('usage: pictures-comment.mjs accept|keep-old|post …')
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)))
