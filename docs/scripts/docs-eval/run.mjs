#!/usr/bin/env node
/**
 * docs-eval runner (#3169) — asks Claude the 20 crouton questions in questions.json through the
 * docs connector and scores each answer with score.mjs.
 *
 *   ANTHROPIC_API_KEY=… node docs/scripts/docs-eval/run.mjs                 # all 20, with the docs
 *   … run.mjs --only bike-rental-schema                                      # one question (comma list ok)
 *   … run.mjs --without-docs                                                 # same questions, no connector
 *   … run.mjs --calibrate                                                    # score the answer key itself
 *   options: --url <mcp url> --questions <file> --out <file.json>
 *
 * Models come from .claude/pipeline-models.json at run time: `default` answers, `review` grades.
 * Normal runs print each FAIL's tools and answer (lines prefixed "| ", cut at 4,000 chars) after Score:.
 * Exit: 0 all PASS/OK · 1 any FAIL/MISMATCH · 2 cannot run (no key, bad option).
 * Manual only: .github/workflows/docs-eval.yml.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveModel } from '../../../scripts/resolve-pipeline-model.mjs'
import { buildGradePrompt, calibrationAnswers, failedOnFailItem, niceSuffix, scoreAnswer } from './score.mjs'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const DEFAULT_QUESTIONS = fileURLToPath(new URL('./questions.json', import.meta.url))
const DEFAULT_URL = 'https://docs.friendlyinter.net/mcp'
const API_URL = 'https://api.anthropic.com/v1/messages'
const MAX_PAUSES = 5

function parseArgs(argv) {
  const opts = { url: DEFAULT_URL, questions: DEFAULT_QUESTIONS, only: null, out: null, withoutDocs: false, calibrate: false }
  const flags = { '--without-docs': 'withoutDocs', '--calibrate': 'calibrate' }
  const valued = { '--url': 'url', '--only': 'only', '--out': 'out', '--questions': 'questions' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (flags[a]) opts[flags[a]] = true
    else if (!valued[a]) throw new Error(`unknown option ${a}`)
    else if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`)
    else opts[valued[a]] = argv[++i]
  }
  return opts
}

/** The questions to ask: all, or the `--only` ids. Throws when `--only` matches none. */
function loadQuestions(opts) {
  const all = JSON.parse(readFileSync(opts.questions, 'utf8'))
  if (!opts.only) return all
  const ids = opts.only.split(',').map(s => s.trim()).filter(Boolean)
  const picked = all.filter(q => ids.includes(q.id))
  if (picked.length === 0) throw new Error(`--only ${opts.only} matches no question id`)
  return picked
}

const emptyUsage = () => ({ input_tokens: 0, output_tokens: 0 })
function addUsage(sum, u = {}) {
  sum.input_tokens += u.input_tokens ?? 0
  sum.output_tokens += u.output_tokens ?? 0
}
const textOf = content => (content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n')

/** One Messages API call. */
async function messages(ctx, body) {
  const res = await ctx.fetch(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': ctx.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'mcp-client-2025-11-20'
    },
    body: JSON.stringify(body)
  })
  if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

/** Ask one question; the answer is the text blocks, the docs reads are the mcp_tool_use blocks. */
async function ask(ctx, question) {
  const body = { model: ctx.model, max_tokens: 4096, messages: [{ role: 'user', content: question }] }
  if (!ctx.opts.withoutDocs) {
    body.mcp_servers = [{ type: 'url', url: ctx.opts.url, name: 'crouton-docs' }]
    body.tools = [{ type: 'mcp_toolset', mcp_server_name: 'crouton-docs' }]
  }
  const content = []
  const usage = emptyUsage()
  for (let turn = 0; turn <= MAX_PAUSES; turn++) {
    const msg = await messages(ctx, body)
    content.push(...(msg.content ?? []))
    addUsage(usage, msg.usage)
    if (msg.stop_reason !== 'pause_turn') break
    // A long server-side tool loop pauses; send the turn back to let it continue.
    body.messages = [...body.messages, { role: 'assistant', content: msg.content }]
  }
  addUsage(ctx.usage.answer, usage)
  return {
    answer: textOf(content),
    toolCalls: content.filter(b => b.type === 'mcp_tool_use').map(b => ({ name: b.name, input: b.input })),
    usage
  }
}

/** The live connector's validate_schema (JSON-RPC; the reply is JSON or an SSE `data:` line, like mcp-smoke.mjs). */
async function validate(ctx, schemaText) {
  const res = await ctx.fetch(ctx.opts.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++ctx.rpcId, method: 'tools/call', params: { name: 'validate_schema', arguments: { schema: schemaText } } })
  })
  const raw = await res.text()
  const line = raw.trimStart().startsWith('{') ? raw : raw.split('\n').find(l => l.startsWith('data:'))?.slice(5)
  if (!line) throw new Error(`validate_schema: no JSON in the reply (HTTP ${res.status})`)
  const reply = JSON.parse(line)
  if (reply.error) throw new Error(`validate_schema: ${reply.error.message ?? JSON.stringify(reply.error)}`)
  return (reply.result?.content ?? []).map(c => c.text).join('\n')
}

/** The grader call; JSON only, parsed from the first `{` to the last `}`. null when unreadable. */
async function grade(ctx, input) {
  const msg = await messages(ctx, { model: ctx.graderModel, max_tokens: 2048, messages: [{ role: 'user', content: buildGradePrompt(input) }] })
  addUsage(ctx.usage.grader, msg.usage)
  const text = textOf(msg.content)
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  }
  catch {
    return null
  }
}

const scorers = ctx => ({ validate: s => validate(ctx, s), grade: i => grade(ctx, i) })

/** Calibrate one question: its expected text must PASS, each fail text must FAIL on its item. */
async function calibrateOne(ctx, q) {
  const texts = calibrationAnswers(q)
  const pass = await scoreAnswer({ q, answer: texts.pass, mode: 'calibrate', ...scorers(ctx) })
  const fails = []
  for (const [i, text] of texts.fails.entries()) {
    fails.push({ item: q.fail[i], ...(await scoreAnswer({ q, answer: text, mode: 'calibrate', ...scorers(ctx) })) })
  }
  const missed = fails.filter(r => !failedOnFailItem(r))
  const problems = [
    ...(pass.pass ? [] : [`expected text FAILED: ${pass.reasons.join('; ')}`]),
    ...missed.map(r => `fail text not caught: ${r.item}`)
  ]
  const ok = problems.length === 0
  const line = `${ok ? 'OK' : 'MISMATCH'} ${q.id} — ${ok ? `expected PASS, ${fails.length}/${fails.length} fail FAIL` : problems.join(' | ')}${niceSuffix(pass.notes)}`
  return { line, result: { id: q.id, ok, pass, fails }, passOk: pass.pass, failOk: fails.length > 0 && missed.length === 0 }
}

async function runCalibration(ctx, questions, log) {
  const results = []
  let bad = 0
  let passOk = 0
  let failOk = 0
  for (const q of questions) {
    try {
      const r = await calibrateOne(ctx, q)
      log(r.line)
      results.push(r.result)
      passOk += r.passOk ? 1 : 0
      failOk += r.failOk ? 1 : 0
      bad += r.result.ok ? 0 : 1
    }
    catch (e) {
      bad++
      log(`MISMATCH ${q.id} — error: ${e.message}`)
      results.push({ id: q.id, ok: false, error: e.message })
    }
  }
  const withFails = questions.filter(q => (q.fail ?? []).length > 0).length
  log(`Calibration: ${passOk}/${questions.length} expected PASS, ${failOk}/${withFails} fail FAIL`)
  return { results, bad }
}

async function scoreOne(ctx, q) {
  const got = await ask(ctx, q.question)
  const r = await scoreAnswer({ q, ...got, mode: ctx.opts.withoutDocs ? 'without-docs' : 'docs', ...scorers(ctx) })
  const line = `${r.pass ? 'PASS' : 'FAIL'} ${q.id} — ${r.pass ? `${got.toolCalls.length} docs tool call(s)` : r.reasons.join('; ')}${niceSuffix(r.notes)}`
  return { line, result: { ...r, answer: got.answer, toolCalls: got.toolCalls, usage: got.usage } }
}

/** A docs tool call as one short label, e.g. `get_page(/docs/x)`; newlines in inputs become spaces. */
function toolLabel({ name, input }) {
  const i = input ?? {}
  const one = v => String(v ?? '').replace(/\r?\n/g, ' ')
  switch (name) {
    case 'get_page': return `get_page(${one(i.path)})`
    case 'search_docs': return `search_docs(${one(i.query)})`
    case 'get_example_schema': return `get_example_schema(${one(i.example)})`
    case 'list_sections': return 'list_sections()'
    case 'validate_schema': return `validate_schema(${String(i.schema ?? '').length} chars)`
    default: return `${name}(…)`
  }
}

const MAX_ANSWER = 4000

/** The block printed after Score: for one failed question — its tools and its answer, each answer line prefixed `| `. */
function failLines(r) {
  const lines = [`--- FAIL ${r.id} ---`]
  if (r.answer === undefined) {
    lines.push('(errored — no answer; reason on the FAIL line above)')
    return lines
  }
  const calls = r.toolCalls ?? []
  lines.push(`tools: ${calls.length ? calls.map(toolLabel).join(', ') : '(none)'}`)
  const text = r.answer.length > MAX_ANSWER ? `${r.answer.slice(0, MAX_ANSWER)}… (cut)` : r.answer
  for (const l of text.split('\n')) lines.push(l ? `| ${l}` : '|')
  return lines
}

async function runScored(ctx, questions, log) {
  if (ctx.opts.withoutDocs) log('docs-eval: --without-docs — the "did not read the docs" rule is skipped')
  const results = []
  for (const q of questions) {
    try {
      const r = await scoreOne(ctx, q)
      log(r.line)
      results.push(r.result)
    }
    catch (e) {
      log(`FAIL ${q.id} — error: ${e.message}`)
      results.push({ id: q.id, pass: false, reasons: [`error: ${e.message}`], notes: [] })
    }
  }
  const score = results.filter(r => r.pass).length
  log(`Score: ${score}/${questions.length}`)
  for (const r of results) if (!r.pass) for (const l of failLines(r)) log(l)
  return { results, bad: questions.length - score }
}

export async function main({ argv = [], env = {}, fetch = globalThis.fetch, log = console.log } = {}) {
  let opts, questions
  try {
    opts = parseArgs(argv)
    if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set')
    questions = loadQuestions(opts)
  }
  catch (e) {
    log(`docs-eval: ${e.message}`)
    return 2
  }

  const config = JSON.parse(readFileSync(join(REPO_ROOT, '.claude/pipeline-models.json'), 'utf8'))
  const ctx = {
    opts,
    fetch,
    apiKey: env.ANTHROPIC_API_KEY,
    model: resolveModel(config, 'default'),
    graderModel: resolveModel(config, 'review'),
    usage: { answer: emptyUsage(), grader: emptyUsage() },
    rpcId: 0
  }
  const { results, bad } = opts.calibrate ? await runCalibration(ctx, questions, log) : await runScored(ctx, questions, log)

  if (opts.out) {
    const report = { date: new Date().toISOString(), model: ctx.model, graderModel: ctx.graderModel, url: opts.url, withoutDocs: opts.withoutDocs, results, usage: ctx.usage }
    writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`)
  }
  return bad > 0 ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main({ argv: process.argv.slice(2), env: process.env, fetch: globalThis.fetch, log: console.log })
    .then(code => process.exit(code))
    .catch((e) => {
      console.error(`docs-eval: ${e.stack ?? e.message}`)
      process.exit(2)
    })
}
