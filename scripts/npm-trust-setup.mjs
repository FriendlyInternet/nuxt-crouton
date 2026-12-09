#!/usr/bin/env node
// npm-trust-setup (#3395) — the owner's ONE-TIME npm setup before the first release (RELEASING.md).
//
// Run from your own laptop after `npm login` (npm >= 11.15.0, 2FA on):
//   node scripts/npm-trust-setup.mjs
//
//   1. creates every public @fyit/* package that is not on npm yet with a tiny placeholder
//      (version 0.0.0-placeholder, no dependencies, dist-tag `placeholder`) — trusted publishing
//      can only be set up for a package that exists;
//   2. lets this repo's release workflow publish every package, only from the `npm-publish` environment:
//      `npm trust github <pkg> --repo FriendlyInternet/nuxt-crouton --file release.yml --environment npm-publish --allow-publish --yes`.
// It prints the plan and asks before changing anything. Safe to re-run: existing packages are not
// re-created, and a package whose trust record already names release.yml and the npm-publish
// environment is skipped; an older record is revoked and re-created. It refuses to run until the
// GitHub environment exists and only `main` may use it (#5066).
//
// Also exports the npm lookups `.github/workflows/release.yml` (should-publish) uses. Node builtins
// only, so the workflow can import it without `pnpm install`.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const REPO = 'FriendlyInternet/nuxt-crouton'
export const WORKFLOW_FILE = 'release.yml'
export const MIN_NPM = '11.15.0'
export const ENVIRONMENT = 'npm-publish'

/** True when `v` (an `npm --version` answer) is at least 11.15.0 — what `npm trust` needs. */
export function npmVersionOk(v, min = MIN_NPM) {
  const parse = s => String(s).trim().replace(/^v/, '').split(/[.-]/).slice(0, 3).map(n => Number.parseInt(n, 10) || 0)
  const [a, b] = [parse(v), parse(min)]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return true
}

/** The placeholder package.json for a package not on npm yet: its name, this repo, no dependencies. */
export function placeholderManifest(pkg) {
  return {
    name: pkg.name,
    version: '0.0.0-placeholder',
    description: `Placeholder so trusted publishing can be set up for ${pkg.name}. The real release replaces it.`,
    repository: { type: 'git', url: `git+https://github.com/${REPO}.git` },
  }
}

/** `npm trust github <name> …` arguments that let release.yml in this repo publish `name` from the npm-publish environment. */
export function trustArgs(name) {
  return ['trust', 'github', name, '--repo', REPO, '--file', WORKFLOW_FILE, '--environment', ENVIRONMENT, '--allow-publish', '--yes']
}

/** Pending changeset files (`.changeset/*.md` other than README.md). */
export function pendingChangesets(root) {
  const dir = join(root, '.changeset')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(f => f.endsWith('.md') && f !== 'README.md').sort()
}

/** `npm view <spec> version` → the answer, or '' when npm has nothing (E404 throws). */
export function npmView(spec) {
  try {
    return execFileSync('npm', ['view', spec, 'version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch {
    return ''
  }
}

/**
 * The public packages npm does not have. `withVersion` checks `<name>@<version>` (the release),
 * otherwise only that the package exists (the setup). Returns names (`@fyit/x` or `@fyit/x@0.2.0`).
 */
export function missingOnNpm(entries, { withVersion = false, view = npmView } = {}) {
  const specs = entries.map(({ pkg }) => (withVersion ? `${pkg.name}@${pkg.version}` : pkg.name))
  return specs.filter(spec => !view(spec))
}

/**
 * `npm trust list <name> --json` stdout → records. npm prints nothing when there are none, otherwise
 * one pretty-printed object per record with blank lines between them (an object has no blank line).
 */
export function parseTrustList(stdout) {
  const t = String(stdout || '').trim()
  if (!t) return []
  return t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).map(s => JSON.parse(s))
}

/**
 * What to do for one package's trust records: `ok` (this repo + release.yml + npm-publish),
 * `replace` (this repo + release.yml with another or no environment — revoke `id`), or `missing`.
 */
export function trustState(records) {
  const ours = (records || []).filter(r => r && r.repository === REPO && r.file === WORKFLOW_FILE)
  if (ours.some(r => r.environment === ENVIRONMENT)) return { state: 'ok' }
  if (ours.length) return { state: 'replace', id: ours[0].id }
  return { state: 'missing' }
}

/**
 * Why the GitHub `npm-publish` environment is not ready, or null when it exists and only the `main`
 * branch may use it. `env` is the environments API answer (null on 404), `policies` the
 * deployment-branch-policies answer.
 */
export function environmentProblem(env, policies) {
  const tail = '— see RELEASING.md, One-time setup, step 0'
  if (!env) return `The GitHub environment \`${ENVIRONMENT}\` does not exist yet ${tail}`
  const p = env.deployment_branch_policy
  if (!p) return `The GitHub environment \`${ENVIRONMENT}\` lets every branch use it; limit it to \`main\` ${tail}`
  if (p.protected_branches !== false || p.custom_branch_policies !== true)
    return `The GitHub environment \`${ENVIRONMENT}\` uses "protected branches"; switch to "Selected branches and tags" with only \`main\` ${tail}`
  const list = (policies && policies.branch_policies) || []
  const okOne = list.length === 1 && list[0].name === 'main' && (list[0].type === undefined || list[0].type === 'branch')
  if (!okOne) {
    const names = list.map(b => `${b.type || 'branch'}:${b.name}`).join(', ') || '(none)'
    return `The GitHub environment \`${ENVIRONMENT}\` must allow only the \`main\` branch, it allows ${names} ${tail}`
  }
  return null
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'inherit', ...opts })
const capture = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return String(e.stdout || '') }
}
const gh = (args) => {
  try {
    const out = execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { data: out.trim() ? JSON.parse(out) : null, error: null }
  } catch (error) {
    return { data: null, error }
  }
}

function checkEnvironment() {
  try {
    execFileSync('gh', ['auth', 'status'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    console.error('The GitHub CLI is needed to check the npm-publish environment: install the GitHub CLI and run `gh auth login`.')
    process.exit(1)
  }
  const { data: env } = gh(['api', `repos/${REPO}/environments/${ENVIRONMENT}`])
  let policies = null
  if (env?.deployment_branch_policy?.custom_branch_policies) {
    policies = gh(['api', `repos/${REPO}/environments/${ENVIRONMENT}/deployment-branch-policies`]).data
  }
  const problem = environmentProblem(env, policies)
  if (problem) {
    console.error(`${problem}\nNothing changed on npm.`)
    process.exit(1)
  }
}

function publishPlaceholder(pkg) {
  const dir = mkdtempSync(join(tmpdir(), 'npm-placeholder-'))
  try {
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify(placeholderManifest(pkg), null, 2)}\n`)
    writeFileSync(join(dir, 'README.md'), `# ${pkg.name}\n\nPlaceholder. The first real release replaces it.\n`)
    // A pre-release version needs an explicit --tag. If npm says the version is only staged,
    // approve it with `npm stage approve` (2FA) and re-run this script.
    run('pnpm', ['publish', '--access', 'public', '--tag', 'placeholder', '--no-git-checks'], { cwd: dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkNpmVersion() {
  const npmV = capture('npm', ['--version']).trim()
  if (npmVersionOk(npmV)) return
  console.error(`npm ${npmV || '(not found)'} is too old: \`npm trust\` needs npm ${MIN_NPM} or newer. Run: npm i -g npm@latest`)
  process.exit(1)
}

/** Which packages are missing, already trusted (ok), need an old record replaced, or need trusting. */
function buildPlan(entries) {
  const missing = missingOnNpm(entries)
  const ok = []
  const toReplace = []
  for (const name of entries.map(e => e.pkg.name).filter(n => !missing.includes(n))) {
    const s = trustState(parseTrustList(capture('npm', ['trust', 'list', name, '--json'])))
    if (s.state === 'ok') ok.push(name)
    else if (s.state === 'replace') toReplace.push({ name, id: s.id })
  }
  const toTrust = entries.map(e => e.pkg.name).filter(name => !ok.includes(name))
  return { missing, ok, toReplace, toTrust }
}

function printPlan({ missing, ok, toReplace, toTrust }) {
  console.log(`\nPlan:`)
  console.log(`  1. create ${missing.length} missing package(s) with a placeholder: ${missing.join(', ') || '(none)'}`)
  console.log(`  2. let ${REPO} ${WORKFLOW_FILE} publish ${toTrust.length} package(s) from the ${ENVIRONMENT} environment${ok.length ? ` (${ok.length} already set up, skipped)` : ''}`)
  if (toReplace.length) console.log(`  3. replace ${toReplace.length} old trust record(s) that lack the ${ENVIRONMENT} environment: ${toReplace.map(r => r.name).join(', ')}`)
}

async function confirmed() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = (await rl.question('\nGo ahead? (yes/no) ')).trim().toLowerCase()
  rl.close()
  return answer === 'yes' || answer === 'y'
}

function createMissing(entries, missing) {
  for (const name of missing) {
    console.log(`\n→ creating ${name}`)
    publishPlaceholder(entries.find(e => e.pkg.name === name).pkg)
  }
  const stillMissing = missingOnNpm(entries.filter(e => missing.includes(e.pkg.name)))
  if (!stillMissing.length) return
  console.error(`\nnpm does not show these yet: ${stillMissing.join(', ')}. If npm said "staged", run \`npm stage approve\` for each, then re-run this script.`)
  process.exit(1)
}

async function main() {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  checkNpmVersion()
  checkEnvironment()
  const { publicPackages } = await import('./pack-check.mjs')
  const entries = publicPackages(root)
  console.log(`${entries.length} public packages. Checking which are on npm…`)
  const plan = buildPlan(entries)
  const { missing, toReplace, toTrust } = plan
  printPlan(plan)
  if (!missing.length && !toTrust.length && !toReplace.length) { console.log('\nNothing to do — every package exists and trusts the release workflow.'); return }
  if (!(await confirmed())) { console.log('Stopped. Nothing changed.'); return }

  createMissing(entries, missing)
  for (const { name, id } of toReplace) {
    console.log(`\n→ npm trust revoke ${name} --id=${id}`)
    run('npm', ['trust', 'revoke', name, `--id=${id}`])
  }
  for (const name of toTrust) {
    console.log(`\n→ npm ${trustArgs(name).join(' ')}`)
    run('npm', trustArgs(name))
  }
  console.log('\nDone. Now reply `ok` on the Version Packages PR.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e?.message || e); process.exit(1) })
}
