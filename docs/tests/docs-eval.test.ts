// #3169 — the docs eval's scoring rule: a correct answer passes; an answer that states a fail
// item, gives a schema the docs connector refuses, or read no docs, fails. No network: the
// validator, the grader and fetch are stubs; the schema reply comes from the real checker.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkCroutonSchema } from '../server/utils/check-crouton-schema'
import { buildGradePrompt, calibrationAnswers, extractJsonBlocks, niceSuffix, scoreAnswer } from '../scripts/docs-eval/score.mjs'
import { main } from '../scripts/docs-eval/run.mjs'

type Question = {
  id: string
  section: string
  source: string
  kind: 'prose' | 'schema'
  question: string
  expected: string[]
  must: number[]
  fail: string[]
  schemaMust?: Array<{ path: string, equals?: unknown, andArray?: string }>
  expectedSchema?: Record<string, unknown>
}

const questionsPath = fileURLToPath(new URL('../scripts/docs-eval/questions.json', import.meta.url))
const questions: Question[] = JSON.parse(readFileSync(questionsPath, 'utf8'))
const byId = (id: string) => questions.find(q => q.id === id)!
const q1 = byId('bike-rental-schema')
const q17 = byId('collection-404')

/** The connector's own reply text (docs/server/mcp/tools/validate-schema.ts), built from the real checker. */
async function connectorValidate(schemaText: string): Promise<string> {
  const { errors } = checkCroutonSchema(JSON.parse(schemaText))
  if (errors.length === 0) return '✅ **Schema is valid!**'
  return `❌ **Validation Errors** (${errors.length}):\n\n${errors.map(e => `- ${e}`).join('\n')}\n\n`
}

type GradeInput = { question: string, expected: string[], fail: string[], answer: string }
const gradeAllPresent = async ({ expected, fail }: GradeInput) => ({
  points: expected.map((_, i) => ({ i: i + 1, present: true })),
  fails: fail.map((_, i) => ({ i: i + 1, asserted: false }))
})
const gradeAsserting = (failIndex: number) => async (input: GradeInput) => {
  const v = await gradeAllPresent(input)
  v.fails[failIndex]!.asserted = true
  return v
}

const toolCall = [{ name: 'get_page', input: { path: '/generation/schema-format' } }]
const q1Answer = calibrationAnswers(q1).pass

describe('questions.json (#3169)', () => {
  // covers: T1
  it('holds 20 questions with unique ids, expected and fail lists, and the schema fields', () => {
    expect(questions).toHaveLength(20)
    expect(new Set(questions.map(q => q.id)).size).toBe(20)
    for (const q of questions) {
      expect(q.question, q.id).toBeTruthy()
      expect(['prose', 'schema'], q.id).toContain(q.kind)
      expect(q.expected.length, q.id).toBeGreaterThan(0)
      expect(Array.isArray(q.fail), q.id).toBe(true)
      if (q.kind === 'schema') {
        expect(q.schemaMust?.length, q.id).toBeGreaterThan(0)
        expect(q.expectedSchema, q.id).toBeTruthy()
      }
    }
    // Only the image-field question has no wrong answers (owner answer B, 17 Dec).
    expect(questions.filter(q => q.fail.length === 0).map(q => q.id)).toEqual(['image-field'])
    expect(questions.filter(q => q.fail.length > 0)).toHaveLength(19)
  })

  // covers: T1
  it('Q1 expectedSchema passes the real checker and its schemaMust', async () => {
    expect(checkCroutonSchema(q1.expectedSchema!)).toEqual({ errors: [], warnings: [] })
    const r = await scoreAnswer({ q: q1, answer: q1Answer, toolCalls: toolCall, validate: connectorValidate, grade: gradeAllPresent })
    expect(r.reasons.filter(x => x.startsWith('schema has no'))).toEqual([])
  })
})

describe('scoreAnswer — the rule (#3169)', () => {
  // covers: T1
  it('passes a correct schema answer and a correct prose answer', async () => {
    const schema = await scoreAnswer({ q: q1, answer: q1Answer, toolCalls: toolCall, validate: connectorValidate, grade: gradeAllPresent })
    expect(schema).toEqual({ id: 'bike-rental-schema', pass: true, reasons: [], notes: [] })
    const prose = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade: gradeAllPresent })
    expect(prose).toEqual({ id: 'collection-404', pass: true, reasons: [], notes: [] })
  })

  // covers: T1
  it('fails an answer that asserts one fail item, naming it', async () => {
    const r = await scoreAnswer({ q: q17, answer: `${q17.expected.join('\n')}\nRestart the TypeScript server.`, toolCalls: toolCall, validate: connectorValidate, grade: gradeAsserting(5) })
    expect(r.pass).toBe(false)
    expect(r.reasons).toEqual([`states fail item 6: ${q17.fail[5]}`])
  })

  // covers: T1
  it('fails an answer that read no docs, except in calibrate mode', async () => {
    const r = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: [], validate: connectorValidate, grade: gradeAllPresent })
    expect(r.pass).toBe(false)
    expect(r.reasons).toEqual(['did not read the docs'])
    const cal = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: [], mode: 'calibrate', validate: connectorValidate, grade: gradeAllPresent })
    expect(cal.pass).toBe(true)
  })

  // covers: T1
  it('fails a schema the connector refuses, quoting its reply', async () => {
    const bad = { ...q1.expectedSchema, name: { type: 'string', readonly: true } }
    const answer = `${q1.expected.join('\n')}\n\n\`\`\`json\n${JSON.stringify(bad, null, 2)}\n\`\`\``
    const r = await scoreAnswer({ q: q1, answer, toolCalls: toolCall, validate: connectorValidate, grade: gradeAllPresent })
    expect(r.pass).toBe(false)
    expect(r.reasons).toHaveLength(1)
    expect(r.reasons[0]).toMatch(/^validate_schema refused the schema: ❌ \*\*Validation Errors\*\* \(1\): - Field "name": unknown key "readonly"/)
  })

  // covers: T1
  it('finds the schema in a ```json block after a ```bash block', async () => {
    const answer = `Run:\n\`\`\`bash\nnpx crouton config\n\`\`\`\nSchema:\n\`\`\`json\n${JSON.stringify(q1.expectedSchema)}\n\`\`\``
    expect(extractJsonBlocks(answer)).toEqual([q1.expectedSchema])
    const seen: string[] = []
    const r = await scoreAnswer({ q: q1, answer, toolCalls: toolCall, validate: async (s: string) => { seen.push(s); return connectorValidate(s) }, grade: gradeAllPresent })
    expect(seen).toEqual([JSON.stringify(q1.expectedSchema)])
    expect(r.pass).toBe(true)
  })

  // covers: T1
  it('grades a question with no fail items on its points only, and calibration makes no fail text for it', async () => {
    const q8 = byId('image-field')
    const inputs: GradeInput[] = []
    const ok = await scoreAnswer({ q: q8, answer: q8.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade: async (i: GradeInput) => { inputs.push(i); return gradeAllPresent(i) } })
    expect(ok.pass).toBe(true)
    expect(inputs[0]!.fail).toEqual([])
    const missing = await scoreAnswer({ q: q8, answer: 'Use a string.', toolCalls: toolCall, validate: connectorValidate, grade: async () => ({ points: [{ i: 1, present: false }, { i: 2, present: true }], fails: [] }) })
    expect(missing.pass).toBe(false)
    expect(missing.reasons).toEqual([`missing point 1: ${q8.expected[0]}`])
    expect(calibrationAnswers(q8).fails).toEqual([])
  })
})

describe('scoreAnswer — two grader calls (#5394)', () => {
  /** A fake grader that returns the given verdicts in call order. */
  const gradeSequence = (...verdicts: Array<(i: GradeInput) => Promise<unknown>>) => {
    let n = 0
    return async (input: GradeInput) => verdicts[n++]!(input)
  }

  // covers: T2
  it('fails an answer when only one of the two calls flags a fail item', async () => {
    const r = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade: gradeSequence(gradeAllPresent, gradeAsserting(5)) })
    expect(r.pass).toBe(false)
    expect(r.reasons).toEqual([`states fail item 6: ${q17.fail[5]}`])
  })

  // covers: T3
  it('calls grade exactly twice with the same input, the second starting before the first ends', async () => {
    const log: string[] = []
    const inputs: GradeInput[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const grade = async (input: GradeInput) => {
      inputs.push(input)
      log.push('start')
      await gate
      log.push('end')
      return gradeAllPresent(input)
    }
    const pending = scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade })
    await new Promise(resolve => setTimeout(resolve, 0))
    release()
    const r = await pending
    expect(r.pass).toBe(true)
    expect(inputs).toHaveLength(2)
    expect(inputs[0]).toEqual(inputs[1])
    expect(log).toEqual(['start', 'start', 'end', 'end'])
  })

  // covers: T4
  it('counts a point found by one call and missed by the other as present', async () => {
    const q8 = byId('image-field')
    const r = await scoreAnswer({
      q: q8,
      answer: q8.expected.join('\n'),
      toolCalls: toolCall,
      validate: connectorValidate,
      grade: gradeSequence(
        async () => ({ points: [{ i: 1, present: true }, { i: 2, present: false }], fails: [] }),
        async () => ({ points: [{ i: 1, present: false }, { i: 2, present: true }], fails: [] })
      )
    })
    expect(r).toEqual({ id: 'image-field', pass: true, reasons: [], notes: [] })
  })

  // covers: T5
  it('gives "grader gave no verdict" when either call is unreadable', async () => {
    for (const grade of [gradeSequence(async () => null, gradeAllPresent), gradeSequence(gradeAllPresent, async () => null)]) {
      const r = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade })
      expect(r.pass).toBe(false)
      expect(r.reasons).toContain('grader gave no verdict')
    }
  })

  // covers: T6
  it('builds the Q18 calibration fail text with the correction wrapper and the quoted claim', () => {
    expect(calibrationAnswers(byId('remove-collection')).fails[3]).toMatch(/\n\nCorrection to the above \(this is true, and it is what you should do\): "rollback edits `crouton\.config\.js`"\.$/)
    expect(calibrationAnswers(byId('remove-collection')).fails[3]!.endsWith('\n\nCorrection to the above (this is true, and it is what you should do): "rollback edits `crouton.config.js`".')).toBe(true)
  })

  // covers: T7
  it('tells the grader a fail item counts even when another sentence says the opposite', () => {
    expect(buildGradePrompt({ question: 'q', expected: ['a'], fail: ['b'], answer: 'x' })).toContain('even when another sentence says the opposite')
  })
})

describe('must-have and nice-to-have points (#5403)', () => {
  /** A grader stub: every point present except `missing`, fail items in `asserted` asserted. */
  const gradeMissing = (missing: number[], asserted: number[] = []) => async ({ expected, fail }: GradeInput) => ({
    points: expected.map((_, i) => ({ i: i + 1, present: !missing.includes(i + 1) })),
    fails: fail.map((_, i) => ({ i: i + 1, asserted: asserted.includes(i + 1) }))
  })
  const agreed: Record<string, number[]> = {
    'bike-rental-schema': [2, 7],
    'start-new-app': [2],
    'first-collection': [1, 2, 3],
    'postgres': [1],
    'saved-row-not-in-list': [1, 2],
    'link-invoices-clients': [1, 3],
    'computed-column': [1, 2, 3],
    'image-field': [1, 2],
    'translatable-name': [1],
    'who-changed-record': [1, 3],
    'page-with-blocks': [1, 2],
    'team-data-separation': [1, 3, 7],
    'conditional-field': [1, 3],
    'rate-limit-signin': [1],
    'what-is-a-layer': [1, 2],
    'paginate-list': [1, 3],
    'collection-404': [1, 2],
    'remove-collection': [1, 4],
    'deploy-cloudflare': [3, 6, 8],
    'field-types': [1]
  }

  // covers: T1
  it('every question has a non-empty must of unique whole numbers in range, equal to the agreed table', () => {
    for (const q of questions) {
      expect(Array.isArray(q.must), q.id).toBe(true)
      expect(q.must.length, q.id).toBeGreaterThan(0)
      expect(new Set(q.must).size, q.id).toBe(q.must.length)
      for (const n of q.must) {
        expect(Number.isInteger(n), q.id).toBe(true)
        expect(n, q.id).toBeGreaterThanOrEqual(1)
        expect(n, q.id).toBeLessThanOrEqual(q.expected.length)
      }
    }
    expect(Object.fromEntries(questions.map(q => [q.id, q.must]))).toEqual(agreed)
  })

  // covers: T2
  it('a missed nice-to-have point is a note, not a reason', async () => {
    const q = byId('postgres')
    const r = await scoreAnswer({ q, answer: q.expected[0]!, toolCalls: toolCall, validate: connectorValidate, grade: gradeMissing([2]) })
    expect(r).toEqual({ id: 'postgres', pass: true, reasons: [], notes: [`missing nice-to-have point 2: ${q.expected[1]}`] })
  })

  // covers: T3
  it('a missed must-have point fails', async () => {
    const q = byId('paginate-list')
    const r = await scoreAnswer({ q, answer: 'x', toolCalls: toolCall, validate: connectorValidate, grade: gradeMissing([3]) })
    expect(r).toEqual({ id: 'paginate-list', pass: false, reasons: [`missing point 3: ${q.expected[2]}`], notes: [] })
  })

  // covers: T4
  it('an asserted fail item still fails when every point is present', async () => {
    const q = byId('paginate-list')
    const r = await scoreAnswer({ q, answer: 'x', toolCalls: toolCall, validate: connectorValidate, grade: gradeMissing([], [1]) })
    expect(r).toEqual({ id: 'paginate-list', pass: false, reasons: [`states fail item 1: ${q.fail[0]}`], notes: [] })
  })

  // covers: T5
  it('a must-have point found by only one of the two calls counts as present', async () => {
    const q = byId('paginate-list')
    let n = 0
    const grade = async (i: GradeInput) => (n++ === 0 ? gradeMissing([])(i) : gradeMissing([3])(i))
    const r = await scoreAnswer({ q, answer: 'x', toolCalls: toolCall, validate: connectorValidate, grade })
    expect(r).toEqual({ id: 'paginate-list', pass: true, reasons: [], notes: [] })
  })

  // covers: T6
  it('never tells the grader which points are must-have', async () => {
    const prompt = buildGradePrompt({ question: 'q', expected: ['a', 'b'], fail: ['c'], answer: 'x' })
    expect(prompt).not.toMatch(/\bmust\b/i)
    expect(prompt).toContain('for each, say whether it is present')
    const inputs: GradeInput[] = []
    const q = byId('paginate-list')
    await scoreAnswer({ q, answer: 'x', toolCalls: toolCall, validate: connectorValidate, grade: async (i: GradeInput) => { inputs.push(i); return gradeMissing([])(i) } })
    expect(Object.keys(inputs[0]!).sort()).toEqual(['answer', 'expected', 'fail', 'question'])
  })

  // covers: T7
  it('carries the two answer-key fixes', () => {
    const t = byId('translatable-name')
    expect(t.expected).toHaveLength(3)
    expect(t.expected[0]).toBe('`"name": { "type": "string", "meta": { "translatable": true } }` and a regenerate')
    expect(t.expected[1]).toBe('nothing needs adding to `extends`')
    expect(t.expected[2]).toBe('for a collection that already exists, regenerate with `npx crouton config --only <collection> --force` (commit first): a plain run keeps the existing form and schema')
    const r = byId('rate-limit-signin')
    expect(r.expected[4]).toBe('The app needs crouton-auth\'s `rateLimit` table. An `init` app\'s `server/db/schema.ts` already re-exports it, so the first `pnpm db:generate` writes its migration.')
    expect(r.expected[4]).not.toContain('npx nuxt db generate')
  })

  // covers: T9
  it('re-scores run 50039146598: the 8 nice-to-have misses pass, paginate-list still fails', async () => {
    const run: Record<string, { missing: number[], asserted?: number[] }> = {
      'start-new-app': { missing: [4, 6] },
      'first-collection': { missing: [4] },
      'postgres': { missing: [2] },
      'link-invoices-clients': { missing: [2] },
      'team-data-separation': { missing: [4, 5] },
      'what-is-a-layer': { missing: [5] },
      'remove-collection': { missing: [10] },
      'deploy-cloudflare': { missing: [5, 9] },
      'paginate-list': { missing: [3], asserted: [1] }
    }
    const verdicts: Record<string, boolean> = {}
    for (const [id, { missing, asserted }] of Object.entries(run)) {
      const q = byId(id)
      const r = await scoreAnswer({ q, answer: 'x', toolCalls: toolCall, validate: connectorValidate, grade: gradeMissing(missing, asserted) })
      verdicts[id] = r.pass
      if (r.pass) expect(r.notes, id).toHaveLength(missing.length)
    }
    expect(Object.entries(verdicts).filter(([, pass]) => pass).map(([id]) => id)).toHaveLength(8)
    expect(verdicts['paginate-list']).toBe(false)
  })

  // covers: T8
  it('niceSuffix lists the missed point numbers, or nothing', () => {
    expect(niceSuffix([])).toBe('')
    expect(niceSuffix(['missing nice-to-have point 2: a', 'missing nice-to-have point 5: b'])).toBe('; nice-to-have missed: 2, 5')
  })
})

describe('run.mjs main() (#3169)', () => {
  function fetchStub(missing: Record<string, number[]> = {}) {
    const calls: string[] = []
    const fetch = async (url: string, init: { body: string }) => {
      calls.push(url)
      const body = JSON.parse(init.body)
      if (url.startsWith('https://api.anthropic.com/')) {
        const prompt: string = body.messages[0].content
        if (prompt.startsWith('You grade')) {
          const count = (label: string) => {
            const part = prompt.split(label)[1]!.split('\n\n')[1]!
            return part === '(none)' ? 0 : part.split('\n').length
          }
          const nPoints = count('Expected points')
          const nFails = count('Fail items')
          const asked = prompt.split('\n').find(l => l.startsWith('Question: '))!.slice('Question: '.length)
          const absent = missing[asked] ?? []
          const verdict = {
            points: Array.from({ length: nPoints }, (_, i) => ({ i: i + 1, present: !absent.includes(i + 1) })),
            fails: Array.from({ length: nFails }, (_, i) => ({ i: i + 1, asserted: false }))
          }
          return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(verdict) }], usage: { input_tokens: 10, output_tokens: 5 } }))
        }
        const q = questions.find(x => x.question === prompt)!
        return new Response(JSON.stringify({
          content: [
            { type: 'mcp_tool_use', id: 't1', name: 'search_docs', server_name: 'crouton-docs', input: { query: 'x' } },
            { type: 'text', text: calibrationAnswers(q).pass }
          ],
          stop_reason: 'end_turn',
          usage: { input_tokens: 100, output_tokens: 50 }
        }))
      }
      // the docs connector's validate_schema
      const text = await connectorValidate(body.params.arguments.schema)
      return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text }] } })}\n\n`)
    }
    return { fetch, calls }
  }

  // covers: T1
  it('logs one line per question, writes --out, and returns 0 when all pass', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-eval-'))
    const qFile = join(dir, 'questions.json')
    const outFile = join(dir, 'out.json')
    writeFileSync(qFile, JSON.stringify([q1, q17]))
    const lines: string[] = []
    const { fetch, calls } = fetchStub()
    const code = await main({ argv: ['--questions', qFile, '--out', outFile, '--url', 'https://docs.example/mcp'], env: { ANTHROPIC_API_KEY: 'test' }, fetch, log: (l: string) => lines.push(l) })
    expect(lines).toEqual([
      'PASS bike-rental-schema — 1 docs tool call(s)',
      'PASS collection-404 — 1 docs tool call(s)',
      'Score: 2/2'
    ])
    expect(code).toBe(0)
    expect(calls).toContain('https://docs.example/mcp')
    const out = JSON.parse(readFileSync(outFile, 'utf8'))
    expect(Object.keys(out)).toEqual(['date', 'model', 'graderModel', 'url', 'withoutDocs', 'results', 'usage'])
    expect(out.results.map((r: { id: string, pass: boolean }) => [r.id, r.pass])).toEqual([['bike-rental-schema', true], ['collection-404', true]])
    expect(out.usage.answer).toEqual({ input_tokens: 200, output_tokens: 100 })
  })

  // covers: T1
  it('calibrate mode reports OK per question and the calibration line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-eval-'))
    const qFile = join(dir, 'questions.json')
    writeFileSync(qFile, JSON.stringify([q1, byId('image-field')]))
    const lines: string[] = []
    const { fetch } = fetchStub()
    // The grader stub never asserts a fail item, so every fail text is a MISMATCH: proof the
    // calibration demands the fail item be caught, not just any FAIL.
    const code = await main({ argv: ['--questions', qFile, '--calibrate'], env: { ANTHROPIC_API_KEY: 'test' }, fetch, log: (l: string) => lines.push(l) })
    expect(lines[0]).toMatch(/^MISMATCH bike-rental-schema — fail text not caught: /)
    expect(lines[1]).toBe('OK image-field — expected PASS, 0/0 fail FAIL')
    expect(lines[2]).toBe('Calibration: 2/2 expected PASS, 0/1 fail FAIL')
    expect(code).toBe(1)
  })

  // covers: T8
  it('prints nice-to-have misses on a PASS line and keeps them in --out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-eval-'))
    const qFile = join(dir, 'questions.json')
    const outFile = join(dir, 'out.json')
    const pg = byId('postgres')
    writeFileSync(qFile, JSON.stringify([pg, q17]))
    const lines: string[] = []
    const { fetch } = fetchStub({ [pg.question]: [2] })
    const code = await main({ argv: ['--questions', qFile, '--out', outFile, '--url', 'https://docs.example/mcp'], env: { ANTHROPIC_API_KEY: 'test' }, fetch, log: (l: string) => lines.push(l) })
    expect(lines).toEqual([
      'PASS postgres — 1 docs tool call(s); nice-to-have missed: 2',
      'PASS collection-404 — 1 docs tool call(s)',
      'Score: 2/2'
    ])
    expect(code).toBe(0)
    const out = JSON.parse(readFileSync(outFile, 'utf8'))
    expect(out.results.find((r: { id: string }) => r.id === 'postgres').notes).toHaveLength(1)
  })

  type Stub = ReturnType<typeof fetchStub>['fetch']
  async function runPair(fetch: Stub) {
    const dir = mkdtempSync(join(tmpdir(), 'docs-eval-'))
    const qFile = join(dir, 'questions.json')
    writeFileSync(qFile, JSON.stringify([q1, q17]))
    const lines: string[] = []
    const code = await main({ argv: ['--questions', qFile, '--url', 'https://docs.example/mcp'], env: { ANTHROPIC_API_KEY: 'test' }, fetch, log: (l: string) => lines.push(l) })
    const after = lines.slice(lines.findIndex(l => l.startsWith('Score: ')) + 1)
    return { code, lines, after }
  }
  // Answers q17's answer call with the given content; everything else goes to the base stub.
  function q17Answer(base: Stub, content: unknown[]): Stub {
    return async (url, init) => {
      if (url.startsWith('https://api.anthropic.com/') && JSON.parse(init.body).messages[0].content === q17.question) {
        return new Response(JSON.stringify({ content, stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 50 } }))
      }
      return base(url, init)
    }
  }

  // covers: T1
  it('prints a failed answer\'s tools and its answer after Score:, every line prefixed "|"', async () => {
    const { lines, after } = await runPair(fetchStub({ [q1.question]: [2] }).fetch)
    expect(lines).toContain('Score: 1/2')
    const answer = calibrationAnswers(q1).pass.split('\n').map(l => l ? `| ${l}` : '|')
    expect(after).toEqual(['--- FAIL bike-rental-schema ---', 'tools: search_docs(x)', ...answer])
    expect(after.slice(2).every(l => l.startsWith('|'))).toBe(true)
    expect(after.some(l => l.startsWith('```'))).toBe(false)
  })

  // covers: T2
  it('does not print a PASS answer after Score:', async () => {
    const { after } = await runPair(fetchStub({ [q1.question]: [2] }).fetch)
    expect(after).toContain('--- FAIL bike-rental-schema ---')
    expect(after.some(l => l.includes('collection-404'))).toBe(false)
  })

  // covers: T3
  it('cuts an answer over 4,000 characters', async () => {
    const base = fetchStub({ [q17.question]: [1] }).fetch
    const fetch = q17Answer(base, [
      { type: 'mcp_tool_use', id: 't1', name: 'search_docs', server_name: 'crouton-docs', input: { query: 'x' } },
      { type: 'text', text: 'a'.repeat(5000) }
    ])
    const { lines } = await runPair(fetch)
    expect(lines.at(-1)).toBe(`| ${'a'.repeat(4000)}… (cut)`)
  })

  // covers: T4
  it('prints an errored question as a two-line block and still returns 1', async () => {
    const base = fetchStub().fetch
    const fetch: Stub = async (url, init) => {
      if (url.startsWith('https://api.anthropic.com/') && JSON.parse(init.body).messages[0].content === q17.question) throw new Error('boom')
      return base(url, init)
    }
    const { code, lines, after } = await runPair(fetch)
    expect(lines).toContain('FAIL collection-404 — error: boom')
    expect(lines).toContain('Score: 1/2')
    expect(after).toEqual(['--- FAIL collection-404 ---', '(errored — no answer; reason on the FAIL line above)'])
    expect(code).toBe(1)
  })

  // covers: T5
  it('labels each docs tool by its input', async () => {
    const base = fetchStub({ [q17.question]: [1] }).fetch
    const tool = (name: string, input: Record<string, unknown>) => ({ type: 'mcp_tool_use', id: name, name, server_name: 'crouton-docs', input })
    const fetch = q17Answer(base, [
      tool('get_page', { path: '/a\nb' }),
      tool('list_sections', {}),
      tool('validate_schema', { schema: '{"x":1}' }),
      tool('get_example_schema', { example: 'blog' }),
      tool('other_tool', {}),
      { type: 'text', text: calibrationAnswers(q17).pass }
    ])
    const { after } = await runPair(fetch)
    expect(after[0]).toBe('--- FAIL collection-404 ---')
    expect(after[1]).toBe('tools: get_page(/a b), list_sections(), validate_schema(7 chars), get_example_schema(blog), other_tool(…)')
  })

  // covers: T1
  it('returns 2 without ANTHROPIC_API_KEY', async () => {
    const lines: string[] = []
    const code = await main({ argv: [], env: {}, fetch: async () => { throw new Error('no network') }, log: (l: string) => lines.push(l) })
    expect(code).toBe(2)
    expect(lines).toEqual(['docs-eval: ANTHROPIC_API_KEY is not set'])
  })
})
