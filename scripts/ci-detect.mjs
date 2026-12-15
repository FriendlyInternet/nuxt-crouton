#!/usr/bin/env node
/**
 * ci-detect — what kind of change is this, and which CI jobs does it need? (#2894)
 *
 * The first workflow consumer of the stage model (harness.config.mjs, via harness-stages.mjs).
 * ci.yml's `changes` job calls this once and every other job gates on its outputs instead of
 * running the same 14 jobs for every code change. Node core only — no pnpm install needed.
 *
 * Outputs (appended to $GITHUB_OUTPUT, JSON for lists):
 *   stage         poc | app | package | infra | none   (highest wins: infra > package > app > poc)
 *   apps          JSON list of apps/* that must be re-checked: the changed apps PLUS every app that
 *                 depends (transitively, @fyit/*) on a changed package. infra, or a push to main,
 *                 means all apps.
 *   packages      JSON list of changed packages/*
 *   pocs          JSON list of changed pocs/*
 *   mcp           'true' when packages/crouton-mcp changed (or infra)
 *   workflows     'true' when .github/(workflows|actions) or .github/labels.yml changed, or docs/pipeline/,
 *                 .claude/, .pi/ (#3730, #4975) — so the pipeline-rules test runs
 *   docs          'true' when docs/** or packages/** changed — the doc checks (#3166) run then, even
 *                 on a docs-only PR whose stage is 'none'
 *   scripts       'true' when the scripts/*.test.mjs suites must run: code changes, or any CI-file
 *                 change (#4139)
 *
 *   EVENT=pull_request FILES="$(git diff --name-only …)" node scripts/ci-detect.mjs
 *   BEFORE=<sha> node scripts/ci-detect.mjs --list-files   # push: files changed since the previous main
 */
import { readdirSync, existsSync, readFileSync, appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { loadStages, stageForPath } from './harness-stages.mjs'
import { deriveWatchPaths, fileMatchesAny } from './deploy-detect.mjs'

// Code paths outside any stage that still change what CI must prove.
const INFRA = [/^scripts\//, /^pnpm-lock\.yaml$/, /^\.github\/workflows\/ci\.yml$/, /^\.github\/actions\/warm-packages\//]

const RANK = { none: 0, poc: 1, app: 2, package: 3, infra: 4 }

const top = (file, root) => file.startsWith(root) ? file.slice(root.length).split('/')[0] : null

const stageOf = (file, model) => {
  if (INFRA.some(re => re.test(file))) return 'infra'
  const { name } = stageForPath(file, model)
  return name && RANK[name] !== undefined ? name : 'none'
}

const topNames = (files, root) => new Set(files.map(f => top(f, root)).filter(Boolean))

function affectedApps({ files, stage, event, apps, readPkg }) {
  if (stage === 'infra' || event === 'push') return apps.map(a => a.name)
  const changed = topNames(files, 'apps/')
  const pkgFiles = files.filter(f => f.startsWith('packages/'))
  const dependsOnChange = (a) => {
    const watch = deriveWatchPaths({ app: a.name, pkg: a.pkg, readPkg: n => readPkg(n.slice('@fyit/'.length)) })
    return pkgFiles.some(f => fileMatchesAny(f, watch))
  }
  return apps.filter(a => changed.has(a.name) || dependsOnChange(a)).map(a => a.name)
}

/**
 * PURE. `apps` = [{ name, pkg }] for every apps/* dir; `readPkg(shortName)` returns a package's
 * package.json (null if unknown) — injected so the dependency walk stays testable.
 */
export function detect({ files = [], event = '', apps = [], readPkg = () => null, model }) {
  const stage = files.map(f => stageOf(f, model)).reduce((hi, s) => RANK[s] > RANK[hi] ? s : hi, 'none')
  const packages = topNames(files, 'packages/')

  const workflows = files.some(f => /^\.github\/(workflows|actions)\//.test(f) || f === '.github/labels.yml' || /^(docs\/pipeline|\.claude|\.pi)\//.test(f))
  return {
    stage,
    apps: affectedApps({ files, stage, event, apps, readPkg }),
    packages: [...packages].sort(),
    pocs: [...topNames(files, 'pocs/')].sort(),
    mcp: stage === 'infra' || packages.has('crouton-mcp'),
    workflows,
    docs: files.some(f => /^(docs|packages)\//.test(f)),
    // A workflow-only PR can still break a scripts/ suite (#4135 → #4138), so CI-file changes run them too.
    scripts: ['app', 'package', 'infra'].includes(stage) || workflows
  }
}

/**
 * PURE (#4139). The git argv that lists a push's changed files. `git show --name-only HEAD`
 * prints NOTHING for a merge commit, so a merged PR on main looked like an empty change.
 *   before = the pre-push SHA (github.event.before); beforeExists = it resolves locally;
 *   parents = HEAD's parent count.
 */
export function pushDiffArgs({ before = '', beforeExists = false, parents = 0 } = {}) {
  if (before && !/^0+$/.test(before) && beforeExists) return ['diff', '--name-only', before, 'HEAD']
  if (parents >= 1) return ['diff', '--name-only', 'HEAD^1', 'HEAD']
  return ['show', '--name-only', '--pretty=format:', 'HEAD']
}

function listPushFiles() {
  const git = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  const before = (process.env.BEFORE || '').trim()
  let beforeExists = false
  if (before && !/^0+$/.test(before)) {
    try { git(['cat-file', '-e', `${before}^{commit}`]); beforeExists = true } catch { beforeExists = false }
  }
  const parents = git(['rev-list', '--parents', '-n1', 'HEAD']).trim().split(/\s+/).length - 1
  const out = git(pushDiffArgs({ before, beforeExists, parents }))
  const files = out.split('\n').map(f => f.trim()).filter(Boolean)
  if (files.length) console.log(files.join('\n'))
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null }
}

function main() {
  if (process.argv.includes('--list-files')) return Promise.resolve().then(listPushFiles)
  return loadStages().then((model) => {
    const apps = existsSync('apps')
      ? readdirSync('apps').filter(n => existsSync(`apps/${n}/package.json`)).map(n => ({ name: n, pkg: readJson(`apps/${n}/package.json`) || {} }))
      : []
    const files = (process.env.FILES || '').split('\n').map(f => f.trim()).filter(Boolean)
    const out = detect({
      files,
      event: process.env.EVENT || '',
      apps,
      readPkg: n => readJson(`packages/${n}/package.json`),
      model
    })
    const lines = Object.entries(out).map(([k, v]) => `${k}=${Array.isArray(v) ? JSON.stringify(v) : v}`)
    console.log(lines.join('\n'))
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n')
  })
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
