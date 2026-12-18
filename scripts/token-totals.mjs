#!/usr/bin/env node
// token-totals.mjs — how many tokens the pipeline used, per day and step (#5478).
//   node scripts/token-totals.mjs --records-dir <dir> [--since YYYY-MM-DD] [--json]
// <dir> is a checkout of the `pipeline-data` branch's records (e.g. `git worktree add /tmp/pd
// pipeline-data` then `--records-dir /tmp/pd/records`). The totalling is pure, in lib/token-totals.mjs.
import { loadRecords } from './epic-numbers-run.mjs'
import { totalTokens, formatTotals } from './lib/token-totals.mjs'

const USAGE = 'usage: node scripts/token-totals.mjs --records-dir <dir> [--since YYYY-MM-DD] [--json]'
const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const dir = flag('--records-dir')
if (!dir) { console.error(USAGE); process.exit(1) }
const since = flag('--since')
if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) { console.error(`--since must be YYYY-MM-DD\n${USAGE}`); process.exit(1) }

let records
try { records = loadRecords(dir) } catch (e) { console.error(e.message); process.exit(1) }
const rows = totalTokens(records, { since })
console.log(args.includes('--json') ? JSON.stringify(rows, null, 2) : formatTotals(rows))
