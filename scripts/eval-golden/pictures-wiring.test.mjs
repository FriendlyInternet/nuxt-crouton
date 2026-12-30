// eval-golden-pictures.yml (#6055): the one run that writes holds no model key and mints its token
// only after the runs are accepted. Reads the real workflow file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC = readFileSync(join(ROOT, '.github/workflows/eval-golden-pictures.yml'), 'utf8')
const LINES = SRC.split('\n')
const CODE = LINES.filter(l => !/^\s*#/.test(l)).map(l => l.replace(/\s+#.*$/, ''))
const code = CODE.join('\n')

/** The job's steps as text blocks (from one `      - ` to the next). */
function steps() {
  const out = []
  for (const l of CODE) {
    if (/^ {6}- /.test(l)) out.push([l])
    else if (out.length && (/^ {7,}\S/.test(l) || !l.trim())) out[out.length - 1].push(l)
  }
  return out.map(s => s.join('\n'))
}
const S = steps()
const idx = re => S.findIndex(s => re.test(s))

test('T2 triggered only by workflow_dispatch', () => {
  const on = code.match(/^on:\n([\s\S]*?)\n\S/m)[1]
  const triggers = on.split('\n').filter(l => /^ {2}\S/.test(l)).map(l => l.trim())
  assert.deepEqual(triggers, ['workflow_dispatch:'])
})

test('T2 workflow permissions are contents: read and actions: read only', () => {
  const perms = code.match(/^permissions:\n((?: {2}.*\n)+)/m)[1].trim().split('\n').map(l => l.trim())
  assert.deepEqual(perms, ['contents: read', 'actions: read'])
})

test('T2 the job runs only on main, never cancels a running start, and checks out without credentials', () => {
  assert.match(code, /^ {4}if: github\.ref == 'refs\/heads\/main'$/m)
  assert.match(code, /^ {4}concurrency:\n {6}group: eval-golden-pictures\n {6}cancel-in-progress: false$/m)
  const co = S[idx(/uses: actions\/checkout@/)]
  assert.match(co, /persist-credentials: false/)
})

test('T2 the only secrets are the App id, the App key and the status secret; no model key, no pi, no install', () => {
  const secrets = [...new Set([...code.matchAll(/secrets\.([A-Z_]+)/g)].map(m => m[1]))].sort()
  assert.deepEqual(secrets, ['HARNESS_APP_ID', 'HARNESS_APP_PRIVATE_KEY', 'STATUS_WEBHOOK_SECRET'])
  assert.doesNotMatch(code, /MODEL_KEY|API_KEY/)
  assert.doesNotMatch(code, /setup-pi|\bpi\s+(-|--)|pnpm install|npm (ci|install)/)
})

test('T2 the token is minted after the accept step and before publishing, with contents and issues write', () => {
  const accept = idx(/id: accept\b/)
  const token = idx(/create-github-app-token@/)
  const pub = idx(/publish-review-captures\.mjs/)
  const post = idx(/pictures-comment\.mjs post/)
  assert.ok(accept >= 0 && token > accept, 'token after accept')
  assert.ok(pub > token && post > pub, 'publish and post after the token')
  assert.match(S[token], /permission-contents: write/)
  assert.match(S[token], /permission-issues: write/)
  assert.match(S[token], /repositories: \$\{\{ github\.event\.repository\.name \}\}/)
  assert.match(S[pub], /--key issue5732/)
  assert.match(S[accept], /GH_TOKEN: \$\{\{ github\.token \}\}/)
  assert.ok(idx(/pictures-comment\.mjs keep-old --key issue5732/) > token)
})

test('T2 inputs reach run: blocks only through env', () => {
  for (const s of S) {
    const run = s.split(/\n {8}run: /)[1]
    if (run) assert.doesNotMatch(run, /\$\{\{\s*inputs\./, s.split('\n')[0])
  }
})

test('T2 every run: block is at most 40 lines', () => {
  for (const s of S) {
    const m = s.match(/\n {8}run: \|\n((?: {10}.*\n?)+)/)
    if (m) assert.ok(m[1].trim().split('\n').length <= 40, s.split('\n')[0])
  }
})
