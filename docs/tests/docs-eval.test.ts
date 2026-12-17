// #3169 — the docs eval's scoring rule: a correct answer passes; an answer that states a fail
// item, gives a schema the docs connector refuses, or read no docs, fails. No network: the
// validator, the grader and fetch are stubs; the schema reply comes from the real checker.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkCroutonSchema } from '../server/utils/check-crouton-schema'
import { buildGradePrompt, calibrationAnswers, extractJsonBlocks, scoreAnswer } from '../scripts/docs-eval/score.mjs'
import { main } from '../scripts/docs-eval/run.mjs'

type Question = {
  id: string
  section: string
  source: string
  kind: 'prose' | 'schema'
  question: string
  expected: string[]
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
    expect(schema).toEqual({ id: 'bike-rental-schema', pass: true, reasons: [] })
    const prose = await scoreAnswer({ q: q17, answer: q17.expected.join('\n'), toolCalls: toolCall, validate: connectorValidate, grade: gradeAllPresent })
    expect(prose).toEqual({ id: 'collection-404', pass: true, reasons: [] })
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
    expect(r).toEqual({ id: 'image-field', pass: true, reasons: [] })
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

describe('run.mjs main() (#3169)', () => {
  function fetchStub() {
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
          const verdict = {
            points: Array.from({ length: nPoints }, (_, i) => ({ i: i + 1, present: true })),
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

  // covers: T1
  it('returns 2 without ANTHROPIC_API_KEY', async () => {
    const lines: string[] = []
    const code = await main({ argv: [], env: {}, fetch: async () => { throw new Error('no network') }, log: (l: string) => lines.push(l) })
    expect(code).toBe(2)
    expect(lines).toEqual(['docs-eval: ANTHROPIC_API_KEY is not set'])
  })
})
