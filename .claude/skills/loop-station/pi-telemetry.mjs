/**
 * pi.dev telemetry → Loop Station WS2 events + the #883 run-outcome ledger.
 *
 * #944 (epic #669) — the convergence adapter. Reads the telemetry surfaces pinned (from
 * REAL captures) in writeups/architecture/pi-telemetry-schema.md and maps them to the two
 * consumers, so a pi run feeds BOTH the trace view and the cost ledger from ONE feed:
 *
 *   - Loop Station WS2 trace events  { ts, kind, name, parent, depth, agentId?, durMs? }
 *     (same shape parse-transcripts.mjs emits for the claude-code-action harness)
 *   - #883 run-outcome LedgerRecord slice  { ts, flow, harness:'pi', model, cost_usd, turns, wall_s }
 *     (validated by scripts/eval-ledger/schema.mjs)
 *
 * CAPTURED SURFACES (the primary feed — built-in, always present):
 *   1. Native session JSONL      ~/.pi/agent/sessions/<slug>/<ts>_<id>.jsonl  (per-message usage)
 *   2. Subagent meta JSON        <slug>/subagent-artifacts/<runId>_<agent>_<idx>_meta.json
 * pi-otel GenAI spans (richer, tool-level nesting) are NOT collected yet — no OTLP receiver
 * is wired — so WS2 from pi is at AGENT granularity for now (one node per subagent). When
 * pi-otel spans are collected, tool-level children can be layered in (TODO, see schema doc §3).
 *   3. Skill loads (#2403)       from the native session JSONL: pi has no skill tool — the model
 *      `read`s `.claude/skills/<name>/SKILL.md`, so each such read is a `kind:'skill'` event
 *      (lib/skill-loads.mjs). These feed the weekly usage rollup (usage.jsonl); a single-use
 *      worker with no subagents still produces a trace from these.
 *
 * HARD PRIVACY RULE (parity with the WS2 transcript parser): forward names + ids + durations
 * + token counts + cost ONLY. NEVER forward message content, task/prompt text, cwd, or tool I/O.
 * Every mapper below picks a whitelist of fields by construction — it never spreads the source.
 *
 * Dependency-free (node built-ins only) so it runs in any CI step without an install — same
 * constraint as scripts/eval-ledger/schema.mjs.
 */

import fs from 'node:fs'
import path from 'node:path'
import { costFromText, costForPiUsage } from '../../../scripts/lib/session-cost.mjs'
import { skillLoadsFromSession, toolCallsFromSession, toolStatsFromSession, formatToolStats } from './lib/skill-loads.mjs'

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** "anthropic/claude-haiku-4-5-20251001:high" → provider "anthropic" (null if no "/"). */
export function providerFromModel(model) {
  if (typeof model !== 'string' || !model.includes('/')) return null
  return model.slice(0, model.indexOf('/')) || null
}

/** Strip the trailing ":<thinking>" qualifier pi appends to a worker's model id. */
export function normalizeModel(model) {
  if (typeof model !== 'string') return ''
  const noThinking = model.includes(':') ? model.slice(0, model.lastIndexOf(':')) : model
  return noThinking
}

/** pi exitCode → the run's own terminal verdict (NOT the ledger merge/ci state). */
export function outcomeFromExitCode(exitCode) {
  const n = num(exitCode)
  if (n === null) return 'error'
  return n === 0 ? 'success' : 'failure'
}

/**
 * Subagent meta JSON (schema doc §2) → a PiRunOutcome. Whitelist only — `meta.task` (the
 * full prompt) and `meta.modelAttempts[].*` content are deliberately dropped.
 * @returns {{
 *   runId:string, agent:string, exitCode:number, durationMs:number, toolCount:number,
 *   timestamp:number, model:string, provider:string|null,
 *   tokens:{input:number,output:number,cacheRead:number,cacheWrite:number,total:number},
 *   turns:number|null, costUsd:number, harness:'pi', outcome:'success'|'failure'|'error'
 * }}
 */
export function subagentMetaToRunOutcome(meta) {
  const m = meta && typeof meta === 'object' ? meta : {}
  const u = m.usage && typeof m.usage === 'object' ? m.usage : {}
  const input = num(u.input) ?? 0
  const output = num(u.output) ?? 0
  const cacheRead = num(u.cacheRead) ?? 0
  const cacheWrite = num(u.cacheWrite) ?? 0
  const model = typeof m.model === 'string' ? m.model : ''
  return {
    runId: String(m.runId ?? ''),
    agent: String(m.agent ?? 'unknown'),
    exitCode: num(m.exitCode) ?? 0,
    durationMs: num(m.durationMs) ?? 0,
    toolCount: num(m.toolCount) ?? 0,
    timestamp: num(m.timestamp) ?? 0,
    model: normalizeModel(model),
    provider: providerFromModel(model),
    tokens: { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite },
    turns: num(u.turns),
    costUsd: num(u.cost) ?? 0,
    harness: 'pi',
    outcome: outcomeFromExitCode(m.exitCode),
  }
}

/**
 * Native session JSONL (schema doc §1) → a usage rollup. Sums the assistant `message` lines'
 * `usage` only; never reads `content`. Useful when there's no subagent meta (e.g. a single
 * decompose run) — gives the {model, provider, tokens, cost} slice the ledger wants.
 */
export function sessionUsageFromJsonl(text) {
  let model = null
  let provider = null
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  let costUsd = 0
  let messageCount = 0
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    if (o.type === 'model_change') {
      if (typeof o.provider === 'string') provider = o.provider
      if (typeof o.modelId === 'string') model = o.modelId
      continue
    }
    if (o.type === 'message' && o.message && o.message.role === 'assistant') {
      const msg = o.message
      const u = msg.usage && typeof msg.usage === 'object' ? msg.usage : {}
      if (typeof msg.model === 'string') model = msg.model
      if (typeof msg.provider === 'string') provider = msg.provider
      tokens.input += num(u.input) ?? 0
      tokens.output += num(u.output) ?? 0
      tokens.cacheRead += num(u.cacheRead) ?? 0
      tokens.cacheWrite += num(u.cacheWrite) ?? 0
      costUsd += num(u.cost && u.cost.total) ?? 0
      messageCount++
    }
  }
  tokens.total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite
  return { model, provider, tokens, costUsd, messageCount }
}

/**
 * Subagent metas → WS2 trace events (one `agent`-kind node per subagent). Sorted by start
 * time; each is a child of `root` at depth 0 — the spawn tree isn't in the meta alone (that
 * needs pi-otel spans), so we don't fabricate nesting. Privacy: name = agent ROLE, never task.
 */
export function subagentMetasToWs2Events(metas) {
  const list = Array.isArray(metas) ? metas : []
  return list
    .map((m) => subagentMetaToRunOutcome(m))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
    .map((o) => {
      const ev = {
        ts: new Date(o.timestamp || 0).toISOString(),
        kind: 'agent',
        name: o.agent,
        parent: 'root',
        depth: 0,
        agentId: o.runId,
      }
      if (o.durationMs) ev.durMs = o.durationMs
      return ev
    })
}

/**
 * PiRunOutcome → a #883 ledger record SLICE (the bits pi telemetry owns: model/cost/turns/
 * wall). Gate/CI/terminal-outcome stay the caller's to fill from the artifact-gate + CI, per
 * "the ledger CONSUMES pi telemetry rather than re-deriving it". Returns a plain object you
 * pass to scripts/eval-ledger/schema.mjs `validate()` (which fills the remaining defaults).
 */
export function runOutcomeToLedgerRecord(outcome, opts = {}) {
  const o = outcome || {}
  const ts = opts.ts ?? (o.timestamp ? new Date(o.timestamp).toISOString() : new Date().toISOString())
  const rec = {
    ts,
    flow: opts.flow ?? `pi-${o.agent ?? 'run'}`,
    skill: opts.skill ?? null,
    harness: 'pi',
    model: o.model ?? '',
    cost_usd: num(o.costUsd),
    turns: num(o.turns),
    wall_s: o.durationMs ? Math.round(o.durationMs / 1000) : null,
    ref: opts.ref ?? null,
  }
  // Let the caller pass through the gate/ci/outcome verdicts it already holds.
  if (opts.artifact_gate) rec.artifact_gate = opts.artifact_gate
  if (opts.ci) rec.ci = opts.ci
  if (opts.outcome) rec.outcome = opts.outcome
  if (opts.notes) rec.notes = opts.notes
  return rec
}

/**
 * Read all subagent meta JSON files under a pi sessions tree (or a flat dir of *_meta.json),
 * returning their parsed objects. Defensive: skips unreadable/invalid files. Local FS only.
 */
export function readSubagentMetas(dir) {
  const out = []
  if (!dir || !fs.existsSync(dir)) return out
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    let entries
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const full = path.join(cur, e.name)
      if (e.isDirectory()) { stack.push(full); continue }
      if (!e.name.endsWith('_meta.json') && !(e.name.endsWith('.json') && /meta/.test(e.name))) continue
      try { out.push(JSON.parse(fs.readFileSync(full, 'utf8'))) } catch { /* skip bad file */ }
    }
  }
  return out
}

/**
 * Read every pi session JSONL under `dir` (the per-run `--session-dir`, or a sessions tree)
 * and return the skill-load events across them (#2403). Local FS only; skips unreadable files.
 */
export function readSessionSkillLoads(dir) {
  return readSessionEvents(dir, skillLoadsFromSession)
}

/**
 * Every tool call across the session JSONL under `dir` → `kind:'tool'` events, name only
 * (#4161). Without these a run that loads no skill and starts no helper traced 0 events.
 */
export function readSessionToolCalls(dir) {
  return readSessionEvents(dir, toolCallsFromSession)
}

/** Recursive walk of `dir`'s *.jsonl → `parse(text)` events, concatenated. Skips unreadable files (#2403, #4161). */
function readSessionEvents(dir, parse) {
  const out = []
  if (!dir || !fs.existsSync(dir)) return out
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    let entries
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const full = path.join(cur, e.name)
      if (e.isDirectory()) { stack.push(full); continue }
      if (!e.name.endsWith('.jsonl')) continue
      try { out.push(...parse(fs.readFileSync(full, 'utf8'))) } catch { /* skip bad file */ }
    }
  }
  return out
}

/** Merge tool-call stats (#2548) across every session JSONL under `dir`. */
export function readSessionToolStats(dir) {
  const total = { calls: {}, claudeReads: [], bashSkillTouches: 0 }
  if (!dir || !fs.existsSync(dir)) return total
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()
    let entries
    try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const full = path.join(cur, e.name)
      if (e.isDirectory()) { stack.push(full); continue }
      if (!e.name.endsWith('.jsonl')) continue
      try {
        const s = toolStatsFromSession(fs.readFileSync(full, 'utf8'))
        for (const [k, v] of Object.entries(s.calls)) total.calls[k] = (total.calls[k] || 0) + v
        total.claudeReads.push(...s.claudeReads)
        total.bashSkillTouches += s.bashSkillTouches
      } catch { /* skip bad file */ }
    }
  }
  total.claudeReads = total.claudeReads.slice(0, 10)
  return total
}

/** Top-level *.jsonl of the per-run session dir only (no recursion: helper event streams are not priced). */
export function readMainSessionFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return []
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
    .map((e) => path.join(dir, e.name))
}

/**
 * Main-session cost (top-level *.jsonl only) + each helper once from its subagent meta.
 * `split` breaks `tokens` into input/output/cacheRead/cacheWrite; `mainFiles` counts the main
 * session files read, so a run with no session can be told apart from a zero-token one (#5478).
 */
export function priceRun(metas, sessionDir) {
  let usd = 0, estimatedUsd = 0, tokens = 0, turns = 0, model = null
  const split = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  const addSplit = (s) => {
    split.input += s?.input || 0; split.output += s?.output || 0
    split.cacheRead += s?.cacheRead || 0; split.cacheWrite += s?.cacheWrite || 0
  }
  const mainFiles = readMainSessionFiles(sessionDir)
  for (const f of mainFiles) {
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch { continue }
    const r = costFromText(text)
    usd += r.usd; estimatedUsd += r.estimatedUsd; tokens += r.tokens; turns += r.turns
    addSplit(r.split)
    model = r.model || model
  }
  for (const m of metas) {
    const o = subagentMetaToRunOutcome(m)
    const t = o.tokens.total
    if (!t && !o.costUsd) continue
    if (o.costUsd > 0) usd += o.costUsd
    else {
      const est = costForPiUsage(m.usage, o.model)
      usd += est; estimatedUsd += est
    }
    tokens += t
    addSplit(o.tokens)
    turns += o.turns ?? 0
    model = o.model || model
  }
  return { usd: Math.round(usd * 1e6) / 1e6, tokens, split, turns, model, estimatedUsd: Math.round(estimatedUsd * 1e6) / 1e6, mainFiles: mainFiles.length }
}

/**
 * The `$GITHUB_OUTPUT` line carrying a run's token split (#5478), or null when no main session
 * file was read — so a missing session never reports zeros.
 */
export function usageOutputLine(cost) {
  if (!cost || !cost.mainFiles) return null
  const s = cost.split || {}
  return 'usage=' + JSON.stringify({ input: s.input || 0, output: s.output || 0, cacheRead: s.cacheRead || 0, cacheWrite: s.cacheWrite || 0, turns: cost.turns || 0 })
}

/**
 * One-shot: a pi telemetry directory (+ optionally the run's session dir) → WS2 trace events
 * (with the leading `meta` header line the data seam expects). Agent events come from the
 * subagent metas; skill and tool-call events from the session JSONL (#2403, #4161). Returns { events, meta } or
 * null when neither surface yielded anything.
 */
export function buildPiTrace(dir, opts = {}) {
  const metas = readSubagentMetas(dir)
  const events = [
    ...subagentMetasToWs2Events(metas),
    ...readSessionSkillLoads(opts.sessionDir),
    ...readSessionToolCalls(opts.sessionDir),
  ].sort((a, b) => Date.parse(a.ts || 0) - Date.parse(b.ts || 0))
  const cost = priceRun(metas, opts.sessionDir)
  if (!events.length && cost.turns === 0) return null
  return {
    meta: {
      kind: 'meta',
      source: 'pi',
      harness: 'pi',
      eventCount: events.length,
      workflow: process.env.GITHUB_WORKFLOW || undefined,
      run: process.env.GITHUB_RUN_ID || undefined,
      cost,
    },
    events,
  }
}

// ── CLI: `node pi-telemetry.mjs <pi-telemetry-dir> [--session <dir>] [--ledger]` ───────────
// Default prints WS2 trace.jsonl (meta header + events). `--session` adds the run's pi
// session dir so skill loads are traced too (#2403). With --ledger, prints one ledger record
// slice per subagent (JSONL). Used by prepare-data.mjs and for manual inspection.
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const tsIdx = args.indexOf('--tool-stats')
  if (tsIdx >= 0) {
    console.log(formatToolStats(readSessionToolStats(args[tsIdx + 1])))
    process.exit(0)
  }
  const sessIdx = args.indexOf('--session')
  const sessionDir = sessIdx >= 0 ? args[sessIdx + 1] : undefined
  const dir = args.find((a, i) => !a.startsWith('--') && !(sessIdx >= 0 && i === sessIdx + 1))
  const ledger = args.includes('--ledger')
  if (!dir && !sessionDir) {
    console.error('usage: node pi-telemetry.mjs <pi-telemetry-dir> [--session <pi-session-dir>] [--ledger] | --tool-stats <pi-session-dir>')
    process.exit(1)
  }
  if (ledger) {
    for (const m of readSubagentMetas(dir)) {
      console.log(JSON.stringify(runOutcomeToLedgerRecord(subagentMetaToRunOutcome(m))))
    }
  } else {
    // Token split → step output, written even when there is no trace to print (#5478).
    if (process.env.GITHUB_OUTPUT) {
      try {
        const line = usageOutputLine(priceRun(readSubagentMetas(dir), sessionDir))
        if (line) fs.appendFileSync(process.env.GITHUB_OUTPUT, line + '\n')
      } catch { /* never change the exit code */ }
    }
    const trace = buildPiTrace(dir, { sessionDir })
    if (!trace) { console.error('no subagent metas and no skill loads found'); process.exit(1) }
    console.log(JSON.stringify(trace.meta))
    for (const e of trace.events) console.log(JSON.stringify(e))
  }
}
