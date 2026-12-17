/**
 * docs-eval scorer (#3169) — decides PASS/FAIL for one answer. No network of its own: the
 * schema check (`validate`) and the grader (`grade`) come in as async functions, from run.mjs
 * in a real run and as stubs in docs/tests/docs-eval.test.ts.
 *
 * The rule: a correct answer passes; an answer that states a fail item, gives a schema the
 * docs connector refuses, or read no docs, fails. An answer missing a must-have point fails; a
 * missed nice-to-have point is only a note.
 *   1. No docs tool call → "did not read the docs" (skipped in `without-docs` and `calibrate`).
 *   2. Schema questions: every fenced JSON object goes to `validate`; a reply with ❌ fails,
 *      quoted. Then `schemaMust` is checked here, in code.
 *   3. Two `grade` calls per question, run side by side; a point counts if either call finds it,
 *      a fail item if either call asserts it. The grader only reports which points are present
 *      and which fail items are asserted; PASS is computed here, never by the grader.
 *      PASS needs every must-have point (`must` in questions.json) and no fail item; nice-to-have
 *      misses are listed as notes. The grader is not told which points are must-have.
 */

/** Every fenced block (```json, ```jsonc or untagged) that parses on its own to a plain object. */
export function extractJsonBlocks(text) {
  const blocks = []
  const fence = /```([\w-]*)[^\n]*\n([\s\S]*?)```/g
  for (const m of String(text ?? '').matchAll(fence)) {
    const lang = m[1].toLowerCase()
    if (lang && lang !== 'json' && lang !== 'jsonc') continue
    try {
      const value = JSON.parse(m[2])
      if (value && typeof value === 'object' && !Array.isArray(value)) blocks.push(value)
    } catch {
      // not JSON — another block may still be the schema
    }
  }
  return blocks
}

function getPath(obj, path) {
  return String(path).split('.').reduce((v, k) => (v && typeof v === 'object' ? v[k] : undefined), obj)
}

/** A `schemaMust` rule holds when some field of the schema has `path === equals` and an array at `andArray`. */
function ruleHolds(schema, rule) {
  return Object.values(schema).some(field =>
    field && typeof field === 'object'
    && (rule.equals === undefined || getPath(field, rule.path) === rule.equals)
    && (rule.andArray === undefined || Array.isArray(getPath(field, rule.andArray))))
}

function describeRule(rule) {
  const parts = [`a field with ${rule.path} = ${JSON.stringify(rule.equals)}`]
  if (rule.andArray) parts.push(`an array ${rule.andArray}`)
  return parts.join(' and ')
}

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim()

/** The prompt the grader model gets. Points and fail items are numbered from 1. */
export function buildGradePrompt({ question, expected, fail, answer }) {
  const list = items => (items.length ? items.map((t, i) => `${i + 1}. ${t}`).join('\n') : '(none)')
  return [
    'You grade an answer about the crouton framework against a fixed answer key.',
    '',
    `Question: ${question}`,
    '',
    'Expected points (for each, say whether it is present: stated, or the same thing said in other words with the same names, commands and keys):',
    list(expected),
    '',
    'Fail items (one is "asserted" if any sentence of the answer recommends it or states it as true, even when another sentence says the opposite; an answer that only warns against it or calls it wrong does NOT assert it):',
    list(fail),
    '',
    'Answer to grade:',
    '"""',
    answer,
    '"""',
    '',
    'Reply with JSON only, no prose, in this shape (one entry per numbered item above):',
    '{"points":[{"i":1,"present":true}],"fails":[{"i":1,"asserted":false}]}'
  ].join('\n')
}

/**
 * Score one answer. `mode` is `docs` (default), `without-docs` or `calibrate`.
 * Returns `{ id, pass, reasons, notes }`; a missing must-have point and an asserted fail item are
 * reasons, a missing nice-to-have point is a note.
 */
export async function scoreAnswer({ q, answer, toolCalls = [], mode = 'docs', validate, grade }) {
  const reasons = []
  if (mode === 'docs' && toolCalls.length === 0) reasons.push('did not read the docs')
  if (q.kind === 'schema') reasons.push(...await schemaReasons(q, answer, validate))
  const fail = q.fail ?? []
  const input = { question: q.question, expected: q.expected, fail, answer }
  // Both calls start at once (never sequential), so a run takes about as long as with one call.
  const verdicts = await Promise.all([grade(input), grade(input)])
  const graded = verdictReasons(q.expected, fail, verdicts, q.must ?? [])
  reasons.push(...graded.reasons)
  return { id: q.id, pass: reasons.length === 0, reasons, notes: graded.notes }
}

/** Rule 2: every fenced JSON object through the connector's validator, then `schemaMust` in code. */
async function schemaReasons(q, answer, validate) {
  const reasons = []
  const blocks = extractJsonBlocks(answer)
  if (blocks.length === 0) return ['no ```json schema block in the answer']
  for (const block of blocks) {
    const reply = String(await validate(JSON.stringify(block)))
    if (reply.includes('❌')) reasons.push(`validate_schema refused the schema: ${oneLine(reply)}`)
  }
  for (const rule of q.schemaMust ?? []) {
    if (!blocks.some(b => ruleHolds(b, rule))) reasons.push(`schema has no ${describeRule(rule)}`)
  }
  return reasons
}

/**
 * Rule 3: PASS needs every must-have point present and no fail item asserted; a missing
 * nice-to-have point becomes a note — decided here, not by the grader. With several verdicts, a
 * point is present if any verdict finds it and a fail item is asserted if any verdict asserts it.
 */
function verdictReasons(expected, fail, verdicts, must = []) {
  const reasons = verdicts.every(v => v && typeof v === 'object') ? [] : ['grader gave no verdict']
  const notes = []
  const points = verdicts.flatMap(v => (Array.isArray(v?.points) ? v.points : []))
  const fails = verdicts.flatMap(v => (Array.isArray(v?.fails) ? v.fails : []))
  expected.forEach((text, i) => {
    if (points.some(p => p?.i === i + 1 && p.present === true)) return
    if (must.includes(i + 1)) reasons.push(`missing point ${i + 1}: ${text}`)
    else notes.push(`missing nice-to-have point ${i + 1}: ${text}`)
  })
  fail.forEach((text, i) => {
    if (fails.some(f => f?.i === i + 1 && f.asserted === true)) reasons.push(`states fail item ${i + 1}: ${text}`)
  })
  return { reasons, notes }
}

/** The run-line suffix for missed nice-to-have points: `''`, or `; nice-to-have missed: 2, 5`. */
export function niceSuffix(notes) {
  const nums = (notes ?? []).map(n => String(n).match(/point (\d+)/)?.[1]).filter(Boolean)
  return nums.length ? `; nice-to-have missed: ${nums.join(', ')}` : ''
}

/** True when a FAIL result was caused by an asserted fail item (what a calibration fail text must show). */
export function failedOnFailItem(result) {
  return !result.pass && result.reasons.some(r => r.startsWith('states fail item'))
}

/**
 * Calibration texts for one question. `pass`: the expected points (plus `expectedSchema` as a
 * ```json block for a schema question) — must PASS. `fails`: one text per fail item — the same
 * correct answer plus one sentence stating that item — must FAIL on that item. A question with
 * `"fail": []` gets no fail texts.
 */
export function calibrationAnswers(q) {
  let pass = q.expected.join('\n')
  if (q.kind === 'schema' && q.expectedSchema) pass += `\n\n\`\`\`json\n${JSON.stringify(q.expectedSchema, null, 2)}\n\`\`\``
  const fails = (q.fail ?? []).map(f => `${pass}\n\nCorrection to the above (this is true, and it is what you should do): ${f}.`)
  return { pass, fails }
}
