#!/usr/bin/env node
/**
 * pr-ui-touched.mjs — the line-level "did this PR change something you can SEE?" answer for the
 * preview-screenshot job (#6098).
 *
 * The picture check decided "a screen changed" from file names only, while the hold-for-look rule
 * (ui-touched.mjs) ignores changes inside `<script>` and comments (#3228). This works out the
 * ui-touched answer for a PR without checking it out: it fetches the merge base and the head commit
 * (shallow, objects only — nothing is checked out, no PR file runs) and runs main's ui-touched.mjs.
 *
 *   node scripts/lib/pr-ui-touched.mjs --pr <n> --head <sha>
 *
 * Reads GITHUB_REPOSITORY, appends `UI_TOUCHED=<0|1>` to $GITHUB_ENV, always exits 0. Fails toward
 * `1` (today's behaviour): any failed step gives `1` plus a `::warning::` naming the step.
 *
 * Dependency-free (Node core only), like the other scripts the CI jobs run without install.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const UI_TOUCHED = fileURLToPath(new URL('../ui-touched.mjs', import.meta.url))

const defaultRun = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })

/**
 * @param {{ repo: string, pr: string|number, head: string, run?: (cmd: string, args: string[]) => string }} o
 * @returns {{ value: '0'|'1', warning?: string }}
 */
export function prUiTouched({ repo, pr, head, run = defaultRun }) {
  const fail = warning => ({ value: '1', warning })
  if (!repo || !pr || !head) return fail('missing repo, --pr or --head')
  const step = (name, fn) => {
    try {
      return { out: String(fn() ?? '').trim() }
    } catch (e) {
      return { error: `${name} failed (${String(e?.message || e).split('\n')[0]})` }
    }
  }
  const base = step('pull lookup', () => run('gh', ['api', `repos/${repo}/pulls/${pr}`, '--jq', '.base.sha']))
  if (base.error) return fail(base.error)
  if (!base.out) return fail('pull lookup gave no base sha')
  const mb = step('compare', () => run('gh', ['api', `repos/${repo}/compare/${base.out}...${head}`, '--jq', '.merge_base_commit.sha']))
  if (mb.error) return fail(mb.error)
  if (!mb.out) return fail('compare gave no merge-base sha')
  const fetched = step('fetch', () => run('git', ['fetch', '--depth=1', 'origin', mb.out, head]))
  if (fetched.error) return fail(fetched.error)
  const ui = step('ui-touched', () => run(process.execPath, [UI_TOUCHED, `${mb.out}..${head}`]))
  if (ui.error) return fail(ui.error)
  if (ui.out === '0') return { value: '0' }
  if (ui.out === '1') return { value: '1' }
  return fail(`ui-touched printed ${JSON.stringify(ui.out)}`)
}

function argOf(argv, name) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let res
  try {
    res = prUiTouched({ repo: env.GITHUB_REPOSITORY, pr: argOf(argv, '--pr'), head: argOf(argv, '--head') })
  } catch (e) {
    res = { value: '1', warning: String(e?.message || e) }
  }
  if (res.warning) console.log(`::warning::pr-ui-touched: ${res.warning} — treating the PR as a screen change (UI_TOUCHED=1)`)
  console.log(`UI_TOUCHED=${res.value}`)
  if (env.GITHUB_ENV) {
    try { appendFileSync(env.GITHUB_ENV, `UI_TOUCHED=${res.value}\n`) } catch (e) { console.log(`::warning::pr-ui-touched: cannot write GITHUB_ENV (${e.message})`) }
  }
  return res.value
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
  process.exit(0)
}
