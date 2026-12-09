#!/usr/bin/env node
// npm-trust-setup (#3395) — the owner's ONE-TIME npm setup before the first release (RELEASING.md).
//
// Run from your own laptop after `npm login` (npm >= 11.15.0, 2FA on):
//   node scripts/npm-trust-setup.mjs
//
//   1. creates every public @fyit/* package that is not on npm yet with a tiny placeholder
//      (version 0.0.0-placeholder, no dependencies, dist-tag `placeholder`) — trusted publishing
//      can only be set up for a package that exists;
//   2. lets this repo's release workflow publish every package:
//      `npm trust github <pkg> --repo FriendlyInternet/nuxt-crouton --file release.yml --allow-publish --yes`.
// It prints the plan and asks before changing anything. Safe to re-run: existing packages are not
// re-created, and a package whose trust list already names release.yml is skipped.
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

/** `npm trust github <name> …` arguments that let release.yml in this repo publish `name`. */
export function trustArgs(name) {
  return ['trust', 'github', name, '--repo', REPO, '--file', WORKFLOW_FILE, '--allow-publish', '--yes']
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

/** True when `npm trust list <name>` output already names this repo's release workflow. */
export function alreadyTrusted(listOutput) {
  const text = String(listOutput || '')
  return text.includes(WORKFLOW_FILE) && text.includes(REPO)
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: 'inherit', ...opts })
const capture = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return String(e.stdout || '') }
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

async function main() {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const npmV = capture('npm', ['--version']).trim()
  if (!npmVersionOk(npmV)) {
    console.error(`npm ${npmV || '(not found)'} is too old: \`npm trust\` needs npm ${MIN_NPM} or newer. Run: npm i -g npm@latest`)
    process.exit(1)
  }
  const { publicPackages } = await import('./pack-check.mjs')
  const entries = publicPackages(root)
  console.log(`${entries.length} public packages. Checking which are on npm…`)
  const missing = missingOnNpm(entries)
  const trusted = entries.map(e => e.pkg.name).filter(name => !missing.includes(name) && alreadyTrusted(capture('npm', ['trust', 'list', name])))
  const toTrust = entries.map(e => e.pkg.name).filter(name => !trusted.includes(name))

  console.log(`\nPlan:`)
  console.log(`  1. create ${missing.length} missing package(s) with a placeholder: ${missing.join(', ') || '(none)'}`)
  console.log(`  2. let ${REPO} ${WORKFLOW_FILE} publish ${toTrust.length} package(s)${trusted.length ? ` (${trusted.length} already set up, skipped)` : ''}`)
  if (!missing.length && !toTrust.length) { console.log('\nNothing to do — every package exists and trusts the release workflow.'); return }

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = (await rl.question('\nGo ahead? (yes/no) ')).trim().toLowerCase()
  rl.close()
  if (answer !== 'yes' && answer !== 'y') { console.log('Stopped. Nothing changed.'); return }

  for (const name of missing) {
    console.log(`\n→ creating ${name}`)
    publishPlaceholder(entries.find(e => e.pkg.name === name).pkg)
  }
  const stillMissing = missingOnNpm(entries.filter(e => missing.includes(e.pkg.name)))
  if (stillMissing.length) {
    console.error(`\nnpm does not show these yet: ${stillMissing.join(', ')}. If npm said "staged", run \`npm stage approve\` for each, then re-run this script.`)
    process.exit(1)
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
