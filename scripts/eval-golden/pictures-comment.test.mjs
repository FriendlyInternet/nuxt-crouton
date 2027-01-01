// pictures-comment.mjs (#6055): the blind side-by-side comment of model-test pictures.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  acceptFile, acceptRun, letters, main, MAX_BYTES, MODEL_NOT_RUN, PNG_SIGNATURE, pubName, renderBody, renderKey, sameModel, WORKFLOW_PATH,
} from './pictures-comment.mjs'
import { MODEL_NOT_RUN as DISPATCH_MODEL_NOT_RUN } from './dispatch.mjs'
import { KEEP_TASKS, PICTURE_TASKS } from './tasks.mjs'
import { shotName, widthsFor } from './site-shots.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(here, 'pictures-comment.mjs')
const REPO = 'FriendlyInternet/nuxt-crouton'
const png = (n = 64) => Buffer.concat([PNG_SIGNATURE, Buffer.alloc(Math.max(0, n - 8), 1)])
const goodMeta = (over = {}) => ({
  path: WORKFLOW_PATH, head_branch: 'main', head_repository: { full_name: REPO }, status: 'completed',
  conclusion: 'success', display_title: 'eval-golden · all × 1 · candidate build', ...over,
})

/** A fake download: in/<id>/eval-golden-summary/… and in/<id>/shots-<task>-<run>/<task>-<run>-<w>.png. */
function round(inDir, id, { model, candidate, run = 1, skip = [], notRun = [], extra = true }) {
  const rows = []
  mkdirSync(join(inDir, id, 'eval-golden-summary'), { recursive: true })
  for (const task of Object.keys(PICTURE_TASKS)) {
    const dir = join(inDir, id, `shots-${task}-${run}`)
    mkdirSync(dir, { recursive: true })
    const files = []
    for (const w of widthsFor(task)) {
      const name = shotName(task, run, w)
      if (skip.includes(name)) continue
      writeFileSync(join(dir, name), png())
      files.push(name)
    }
    writeFileSync(join(dir, 'shots.json'), JSON.stringify({ files, failed: [] }))
    if (extra) writeFileSync(join(dir, `${task}-${run}-999.png`), png())
    rows.push({ task, run, verdict: 'PASS', reason: notRun.includes(task) ? MODEL_NOT_RUN : 'ok', model, candidate })
  }
  writeFileSync(join(inDir, id, 'eval-golden-summary', 'eval-golden-summary.json'), JSON.stringify({ model, candidate, rows }))
}

function cli(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, GITHUB_REPOSITORY: REPO, GH_TOKEN: '', GITHUB_STEP_SUMMARY: '' } })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

test('MODEL_NOT_RUN matches the text dispatch.mjs writes', () => {
  assert.equal(MODEL_NOT_RUN, DISPATCH_MODEL_NOT_RUN)
})

// T1 (1): the rule — nothing published or posted names a candidate, model or run.
test('T1.1 the body and every published file name carry no candidate, model or run id', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pics-'))
  const inDir = join(tmp, 'in')
  const ids = ['52800000001', '52800000002']
  round(inDir, ids[0], { model: 'mistral-5-flash', candidate: 'mistral-5-flash' })
  round(inDir, ids[1], { model: 'claude-haiku-5-5', candidate: 'haiku-5-5' })
  const out = join(tmp, 'pub', 'pictures')
  const r = cli(['accept', '--runs', ids.join(','), '--run-index', '1', '--in', inDir, '--out', out, '--dry-run'])
  assert.equal(r.code, 0, r.err)
  const plan = JSON.parse(readFileSync(join(tmp, 'pub', 'pictures-plan.json'), 'utf8'))
  const body = renderBody({ repo: REPO, sha: 'a'.repeat(40), letters: plan.letters, cells: plan.cells })
  const files = readdirSync(out)
  assert.ok(files.length > 0)
  const banned = ['mistral-5-flash', 'haiku-5-5', 'claude-haiku-5-5', ...ids]
  for (const word of banned) {
    assert.ok(!body.includes(word), `body names ${word}`)
    for (const f of files) assert.ok(!f.includes(word), `${f} names ${word}`)
  }
  // the printed body (before the key) carries letters only too
  const printedBody = r.out.split('### Model test pictures — the key')[0]
  for (const word of banned) assert.ok(!printedBody.includes(word), `printed body names ${word}`)
  // the key stays outside the publish folder
  assert.ok(!files.includes('pictures-plan.json'))
  for (const f of files) assert.match(f, /^layout-[a-z-]+-\d+-[AB]\.png$/)
})

// T1 (2)
test('T1.2 the same ids in any order give the same letters', () => {
  const a = letters(['52800000001', '52800000002', '52800000003'])
  const b = letters(['52800000003', '52800000001', '52800000002'])
  assert.deepEqual([...a].sort(), [...b].sort())
  assert.deepEqual([...a.values()].sort(), ['A', 'B', 'C'])
  assert.deepEqual([...letters(['1', '2'])].sort(), [...letters(['2', '1'])].sort())
})

// T1 (3)
test('T1.3 a missing picture and a "model did not run" row render "no picture", no <img', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pics-'))
  const inDir = join(tmp, 'in')
  round(inDir, '101', { model: 'm1', candidate: 'c1', skip: ['layout-staff-1-390.png'] })
  round(inDir, '202', { model: 'm2', candidate: 'c2', notRun: ['layout-visitor'] })
  const r = cli(['accept', '--runs', '101,202', '--run-index', '1', '--in', inDir, '--out', join(tmp, 'pub', 'pictures'), '--dry-run'])
  assert.equal(r.code, 0, r.err)
  const plan = JSON.parse(readFileSync(join(tmp, 'pub', 'pictures-plan.json'), 'utf8'))
  const L = letters(['101', '202'])
  assert.equal(plan.cells['layout-staff'][390][L.get('101')], null)
  assert.equal(plan.cells['layout-staff'][1280][L.get('101')], pubName('layout-staff', 1280, L.get('101')))
  for (const w of widthsFor('layout-visitor')) assert.equal(plan.cells['layout-visitor'][w][L.get('202')], null)
  assert.ok(!existsSync(join(tmp, 'pub', 'pictures', pubName('layout-visitor', 390, L.get('202')))))

  const body = renderBody({ repo: REPO, sha: 'b'.repeat(40), letters: ['A', 'B'], cells: { 'layout-staff': { 390: { A: null, B: 'layout-staff-390-B.png' } } } })
  const staffRow = body.split('\n').find(l => l.startsWith('<tr><td>phone 390</td>') && l.includes('layout-staff-390-B.png'))
  assert.equal(staffRow, `<tr><td>phone 390</td><td>no picture</td><td><img width="260" src="https://raw.githubusercontent.com/${REPO}/${'b'.repeat(40)}/layout-staff-390-B.png"></td></tr>`)
  // a task with no cells at all: every cell is "no picture"
  const visitorPart = body.split('#### Book a room')[1].split('####')[0]
  assert.ok(!visitorPart.includes('<img'))
  assert.match(visitorPart, /no picture/)
})

test('T1.3b the body shape: provenance header, one review brief with one @pmcp, depth in <details>, no markers', () => {
  const body = renderBody({ repo: REPO, sha: 'c'.repeat(40), letters: ['A', 'B'], cells: {} })
  const lines = body.split('\n')
  assert.equal(lines[0], '> 🤖 **pi.dev harness** · Model test pictures (CI) · _blind comparison, epic #5732_')
  assert.equal(lines[2], '👀 **Review** — layouts side by side, model names hidden. @pmcp')
  assert.equal(lines[3], '**Needs:** look, and tell the cyan chat which letter you prefer; no reply here')
  assert.equal(body.match(/@pmcp/g).length, 1)
  assert.ok(body.indexOf('<details>') > body.indexOf('**Needs:**'))
  for (const t of Object.values(PICTURE_TASKS)) { assert.ok(body.includes(`#### ${t.title}`)); assert.ok(body.includes(`> ${t.goal}`)) }
  // the keep tasks (#6075, #6095) get their own headings, never layout-staff's "Bookings overview"
  assert.ok(body.includes('#### Keep the layout: add a chart') && body.includes('#### Keep the layout: change the text'))
  assert.ok(body.includes('#### Keep the layout: add a chart, place not given'))
  assert.equal(new Set(Object.values(PICTURE_TASKS).map((t) => t.title)).size, Object.keys(PICTURE_TASKS).length)
  for (const t of Object.values(KEEP_TASKS)) assert.notEqual(t.title, 'Bookings overview')
  assert.match(body, /tablet 768/)
  assert.match(body, /laptop 1280/)
  for (const m of ['review-capture:', 'pipeline-plan', 'ticket-review', 'reply-record', 'actions/runs']) assert.ok(!body.includes(m), `carries ${m}`)
})

// T1 (4)
test('T1.4 acceptRun refuses what it must and accepts a completed/failure run', () => {
  const ok = { meta: goodMeta(), summary: { model: 'm' }, hasShots: true, repo: REPO }
  assert.deepEqual(acceptRun(ok), { ok: true })
  assert.deepEqual(acceptRun({ ...ok, meta: goodMeta({ conclusion: 'failure' }) }), { ok: true })
  const why = over => acceptRun({ ...ok, ...over }).why
  assert.equal(why({ meta: goodMeta({ display_title: 'eval-golden · all × 1 · candidate build · model skipped' }) }), 'the model was skipped')
  assert.equal(why({ meta: goodMeta({ path: '.github/workflows/ci.yml' }) }), 'not a Model test set run')
  assert.equal(why({ meta: null }), 'not a Model test set run')
  assert.equal(why({ meta: goodMeta({ head_branch: 'work-6042' }) }), 'not started on main')
  assert.equal(why({ meta: goodMeta({ head_repository: { full_name: 'someone/fork' } }) }), 'started from another repo')
  assert.equal(why({ meta: goodMeta({ status: 'in_progress' }) }), 'not finished')
  assert.equal(why({ summary: null }), 'no summary upload (expired?)')
  assert.equal(why({ hasShots: false }), 'no pictures upload (expired, or ran before #6042)')
})

// T1 (5)
test('T1.5 sameModel catches one model under two candidate names', () => {
  const hit = sameModel([['1', { model: 'claude-opus-5-5', candidate: 'build' }], ['2', { model: 'claude-opus-5-5', candidate: 'review' }]])
  assert.deepEqual(hit, { a: '1', b: '2', model: 'claude-opus-5-5' })
  assert.equal(sameModel([['1', { model: 'claude-opus-5-5', candidate: 'x' }], ['2', { model: 'mistral-5-flash', candidate: 'x' }]]), null)
})

// T1 (6)
test('T1.6 acceptFile rejects a wrong name, a wrong run index, no PNG signature and a file over 5 MB', () => {
  assert.equal(acceptFile('layout-staff-1-390.png', png(), 1), true)
  assert.equal(acceptFile('layout-reception-1-768.png', png(), 1), true)
  assert.equal(acceptFile('layout-staff-1-768.png', png(), 1), false) // staff has no tablet width
  assert.equal(acceptFile('shots.json', png(), 1), false)
  assert.equal(acceptFile('small-crud-1-390.png', png(), 1), false)
  assert.equal(acceptFile('layout-staff-2-390.png', png(), 1), false)
  assert.equal(acceptFile('layout-staff-1-390.png', Buffer.from('not a png at all'), 1), false)
  assert.equal(acceptFile('layout-staff-1-390.png', png(MAX_BYTES), 1), true)
  assert.equal(acceptFile('layout-staff-1-390.png', png(MAX_BYTES + 1), 1), false)
})

// T1 (7)
test('T1.7 the --dry-run CLI prints letters only, and refuses with one plain line', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pics-'))
  const inDir = join(tmp, 'in')
  round(inDir, '101', { model: 'claude-opus-5-5', candidate: 'build' })
  round(inDir, '202', { model: 'mistral-5-flash', candidate: 'mistral-5-flash' })
  const out = join(tmp, 'pub', 'pictures')
  const r = cli(['accept', '--runs', '101,202', '--run-index', '1', '--in', inDir, '--out', out, '--dry-run'])
  assert.equal(r.code, 0, r.err)
  assert.match(r.err, /accepted 28 picture\(s\), ignored \d+ file\(s\)/)
  assert.match(r.out, /<th>A<\/th><th>B<\/th>/)
  assert.match(r.out, /0{40}\/layout-staff-390-[AB]\.png/)
  assert.match(r.out, /\| letter \| candidate \| model \| run id \|/)

  const runIndex3 = cli(['accept', '--runs', '101,202', '--run-index', '3', '--in', inDir, '--out', join(tmp, 'p3', 'pictures'), '--dry-run'])
  assert.equal(runIndex3.code, 1)
  assert.match(runIndex3.err, /no pictures for run index 3/)
  assert.ok(!existsSync(join(tmp, 'p3', 'pictures-plan.json')))

  round(inDir, '303', { model: 'claude-opus-5-5', candidate: 'review' })
  const same = cli(['accept', '--runs', '101,303', '--run-index', '1', '--in', inDir, '--out', join(tmp, 'p4', 'pictures'), '--dry-run'])
  assert.equal(same.code, 1)
  assert.match(same.err, /run 303 refused: same model as run 101/)

  mkdirSync(join(inDir, '404', 'eval-golden-summary'), { recursive: true })
  writeFileSync(join(inDir, '404', 'eval-golden-summary', 'eval-golden-summary.json'), JSON.stringify({ model: 'x', rows: [] }))
  const noShots = cli(['accept', '--runs', '101,404', '--run-index', '1', '--in', inDir, '--out', join(tmp, 'p5', 'pictures'), '--dry-run'])
  assert.equal(noShots.code, 1)
  assert.match(noShots.err, /run 404 refused: no pictures upload/)

  const one = cli(['accept', '--runs', '101', '--run-index', '1', '--in', inDir, '--out', join(tmp, 'p6', 'pictures'), '--dry-run'])
  assert.equal(one.code, 1)
})

test('T1.7b accept reads the run record through the API and refuses a skipped branch run on its first failing check', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pics-'))
  const inDir = join(tmp, 'in')
  round(inDir, '101', { model: 'm1', candidate: 'c1' })
  round(inDir, '202', { model: 'm2', candidate: 'c2' })
  const metaFor = { 101: goodMeta(), 202: goodMeta({ head_branch: 'work-6042', display_title: 'eval-golden · all × 1 · candidate build · model skipped' }) }
  const fetchImpl = async (url) => {
    const id = String(url).match(/actions\/runs\/(\d+)/)[1]
    return new Response(JSON.stringify(metaFor[id]), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const logs = []
  const code = await main(['accept', '--runs', '101,202', '--in', inDir, '--out', join(tmp, 'pub', 'pictures')], { env: { GITHUB_REPOSITORY: REPO, GH_TOKEN: 't' }, fetchImpl, log: m => logs.push(m) })
  assert.equal(code, 1)
  assert.deepEqual(logs, ['run 202 refused: not started on main'])
})

test('keep-old: 404 is the first time; 200 keeps the old commit; "already exists" is fine; other errors fail', async () => {
  const sha = 'd'.repeat(40)
  const run = async (answers) => {
    const calls = []
    const fetchImpl = async (url, init) => {
      calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : null })
      const [status, body] = answers.shift()
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    }
    const logs = []
    const code = await main(['keep-old', '--key', 'issue5732'], { env: { GITHUB_REPOSITORY: REPO, GH_TOKEN: 't' }, fetchImpl, log: m => logs.push(m) })
    return { code, calls, logs }
  }
  const first = await run([[404, { message: 'Not Found' }]])
  assert.equal(first.code, 0)
  assert.deepEqual(first.logs, ['first comparison, nothing to keep'])
  assert.match(first.calls[0].url, /git\/ref\/review-captures\/issue5732$/)

  const kept = await run([[200, { object: { sha } }], [201, {}]])
  assert.equal(kept.code, 0)
  assert.deepEqual(kept.calls[1].body, { ref: `refs/review-captures/issue5732-${sha.slice(0, 12)}`, sha })

  assert.equal((await run([[200, { object: { sha } }], [422, { message: 'Reference already exists' }]])).code, 0)
  assert.equal((await run([[200, { object: { sha } }], [500, { message: 'boom' }]])).code, 1)
})

test('post: exits 1 without a comment id; prints comment=<id> and writes the key to the step summary', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pics-'))
  const planFile = join(tmp, 'pictures-plan.json')
  writeFileSync(planFile, JSON.stringify({ letters: ['A', 'B'], cells: {}, key: { letters: [['101', 'B'], ['202', 'A']], byId: { 101: { candidate: 'build', model: 'claude-opus-5-5' }, 202: { candidate: 'mistral-5-flash', model: 'mistral-5-flash' } } } }))
  const summary = join(tmp, 'summary.md')
  const posted = []
  const ok = async (url, init) => { posted.push(JSON.parse(init.body).body); return new Response(JSON.stringify({ id: 42 }), { status: 201 }) }
  const env = { GITHUB_REPOSITORY: REPO, GH_TOKEN: 't', GITHUB_STEP_SUMMARY: summary }
  assert.equal(await main(['post', '--plan', planFile, '--sha', 'e'.repeat(40), '--issue', '5732'], { env, fetchImpl: ok, log: () => {} }), 0)
  assert.ok(!posted[0].includes('claude-opus-5-5') && !posted[0].includes('101'))
  const key = readFileSync(summary, 'utf8')
  assert.match(key, /\| A \| mistral-5-flash \| mistral-5-flash \| 202 \|/)
  assert.match(key, /\| B \| build \| claude-opus-5-5 \| 101 \|/)
  const bad = async () => new Response(JSON.stringify({ message: 'nope' }), { status: 403 })
  assert.equal(await main(['post', '--plan', planFile, '--sha', 'e'.repeat(40), '--issue', '5732'], { env: { ...env, GH_WAIT_MAX_MIN: '0' }, fetchImpl: bad, log: () => {} }), 1)
})

test('renderKey lists letters in order', () => {
  const k = renderKey({ letters: new Map([['2', 'B'], ['1', 'A']]), byId: { 1: { candidate: 'c1', model: 'm1' }, 2: { candidate: 'c2', model: 'm2' } } })
  assert.ok(k.indexOf('| A | c1 | m1 | 1 |') < k.indexOf('| B | c2 | m2 | 2 |'))
})

// T1 (8)
test('T1.8 every GitHub API call goes through waitingFetch; no bare fetch(', () => {
  const src = readFileSync(SCRIPT, 'utf8')
  assert.match(src, /waitingFetch/)
  const bare = src.split('\n').filter(l => /(^|[^\w.])fetch\(/.test(l) && !/^\s*(\/\/|\*)/.test(l))
  assert.deepEqual(bare, [])
})
