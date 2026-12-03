// node --test scripts/lib/activity-guard.test.mjs
// #4831 (epic #4679): Activité is recorded on the server only. Every package list
// endpoint that creates, changes or deletes team data — plus five extra save paths —
// must ask for an entry (`crouton:activity`, or the wrappers `recordSalesActivity` /
// `recordOrderActivity` in crouton-sales and `recordRedirectActivity` in crouton-core). The browser no longer sends one,
// so an endpoint that forgets would vanish from Activité without anyone noticing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Log/state tables that are not admin edits: `<package>/<collection>` → reason. */
const ALLOW = new Map([
  ['crouton-bookings/emaillogs', 'send log written by the mailer, not an admin edit'],
  ['crouton-sales/kdsbumps', 'kitchen-screen state'],
  ['crouton-sales/orderitems', 'order lines; the order itself is recorded'],
  ['crouton-sales/orders', 'orders are recorded by the kassa order endpoints'],
  ['crouton-sales/printqueues', 'print queue state'],
])

/** Save paths outside the generated collections that must record too. */
const EXTRA = [
  'packages/crouton-core/server/api/teams/[id]/crouton-redirects/index.post.ts',
  'packages/crouton-core/server/api/teams/[id]/crouton-redirects/[redirectId].patch.ts',
  'packages/crouton-core/server/api/teams/[id]/crouton-redirects/[redirectId].delete.ts',
  'packages/crouton-sales/server/api/crouton-sales/teams/[id]/events/[eventId]/products/import.post.ts',
  'packages/crouton-sales/server/api/crouton-sales/teams/[id]/events/[eventId]/orders.delete.ts',
]

const SAVE_FILE = /^(index\.post\.ts|\[[A-Za-z]+Id\]\.(patch|delete)\.ts)$/
const RECORDS = [/crouton:activity/, /\b(recordSalesActivity|recordOrderActivity|recordRedirectActivity)\(/]

const dirs = p => (existsSync(p) ? readdirSync(p).filter(n => statSync(join(p, n)).isDirectory()) : [])

/** Every collection save file under `root` as `{ rel, key }` (key = `<pkg>/<collection>`). */
function collectionSaveFiles(root) {
  const out = []
  for (const pkg of dirs(join(root, 'packages'))) {
    for (const col of dirs(join(root, 'packages', pkg, 'collections'))) {
      const teamDir = join('packages', pkg, 'collections', col, 'server', 'api', 'teams', '[id]')
      for (const sub of dirs(join(root, teamDir))) {
        for (const f of readdirSync(join(root, teamDir, sub))) {
          if (SAVE_FILE.test(f)) out.push({ rel: join(teamDir, sub, f), key: `${pkg}/${col}` })
        }
      }
    }
  }
  return out
}

/** The scanned files (allowlist applied) — exposed so a test can prove the scan is not empty. */
function scannedFiles(root) {
  const files = collectionSaveFiles(root).filter(f => !ALLOW.has(f.key)).map(f => f.rel)
  for (const extra of EXTRA) if (existsSync(join(root, extra))) files.push(extra)
  return files
}

/** Relative paths of save files that never ask for an Activité entry. */
function findUnrecorded(root) {
  return scannedFiles(root).filter((rel) => {
    const src = readFileSync(join(root, rel), 'utf8')
    return !RECORDS.some(re => re.test(src))
  })
}

// covers: T1
test('every package list endpoint and the 5 extra save paths record an Activité entry', () => {
  assert.deepEqual(findUnrecorded(repoRoot), [])
})

// covers: T1
test('the scan is real: at least 40 files, and every extra save path exists', () => {
  const files = scannedFiles(repoRoot)
  assert.ok(files.length >= 40, `scanned only ${files.length} files`)
  for (const extra of EXTRA) assert.ok(existsSync(join(repoRoot, extra)), `${extra} moved or was removed — update EXTRA`)
})

// covers: T1
test('the allowlist is exactly 5 live collection directories', () => {
  assert.equal(ALLOW.size, 5)
  for (const [key, reason] of ALLOW) {
    const [pkg, col] = key.split('/')
    assert.ok(existsSync(join(repoRoot, 'packages', pkg, 'collections', col)), `${key} is no longer a collection — remove it from ALLOW`)
    assert.ok(reason.length > 0)
  }
  const keys = new Set(collectionSaveFiles(repoRoot).map(f => f.key))
  for (const key of ALLOW.keys()) assert.ok(keys.has(key), `${key} has no save endpoint — remove it from ALLOW`)
})

// covers: T1
test('removing the recording call from a copy makes the guard name exactly that file', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'activity-guard-'))
  try {
    const location = join('packages', 'crouton-bookings', 'collections', 'locations', 'server', 'api', 'teams', '[id]', 'bookings-locations', '[locationId].patch.ts')
    const imp = EXTRA[3]
    const locSrc = readFileSync(join(repoRoot, location), 'utf8')
    const impSrc = readFileSync(join(repoRoot, imp), 'utf8')
    assert.match(locSrc, /crouton:activity/, 'the sample file must record before stripping')
    assert.match(impSrc, /recordSalesActivity\(/, 'the sample file must record before stripping')

    const put = (rel, src) => { mkdirSync(join(tmp, dirname(rel)), { recursive: true }); writeFileSync(join(tmp, rel), src) }
    put(location, locSrc.replaceAll('crouton:activity', 'crouton:nothing'))
    put(imp, impSrc.replaceAll('recordSalesActivity(', 'skipSalesActivity('))
    // A recorded copy next to them must NOT be listed.
    put(EXTRA[0], "callHook('crouton:activity', {})")

    assert.deepEqual(findUnrecorded(tmp).sort(), [location, imp].sort())
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
