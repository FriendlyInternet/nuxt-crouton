/**
 * Unknown-option check for the citty commands (#5554).
 *
 * citty parses with `strict: false`, so an option a command doesn't know is kept and never
 * reported — `init app --dryrun` used to write the whole app. This module finds those options
 * the way citty would read the argv, and builds the message. It only REPORTS: the bins decide
 * to exit (#2730).
 *
 * No imports and only erasable TS syntax, so plain Node 22 can import it too
 * (scripts/check-doc-claims.mjs shares this exact rule).
 */

export interface ArgDef {
  type?: string
  alias?: string | string[]
}

export interface Finding {
  option: string
  /** `misplaced`: an option typed before the command name. */
  kind: 'unknown' | 'missing-value' | 'misplaced'
  /** The given value, for a `missing-value` finding. */
  value?: string
  suggestion?: string
}

export interface FindOptions {
  /** Accept `--version` / `-v` (only where citty itself handles them). */
  allowVersion?: boolean
}

interface SubCommand { args?: Record<string, ArgDef> }

/** What the argv is judged against: option type by long name / by short letter, plus the names to suggest. */
interface Index {
  long: Map<string, string>
  short: Map<string, string>
  known: string[]
  findings: Finding[]
}

const STRING_TYPES = new Set(['string', 'enum'])
const HELP = new Set(['--help', '-h'])
const VERSION = new Set(['--version', '-v'])

const camel = (s: string): string => s.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
const kebab = (s: string): string => s.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)
const squash = (s: string): string => s.toLowerCase().replace(/-/g, '')
const isHelp = (a: string): boolean => HELP.has(a)

function nextRow(prev: number[], ch: string, b: string, i: number): number[] {
  const row = [i]
  for (let j = 1; j <= b.length; j++) {
    row.push(Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (ch === b[j - 1] ? 0 : 1)))
  }
  return row
}

function levenshtein(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) row = nextRow(row, a[i - 1]!, b, i)
  return row[b.length]!
}

/** The closest known option, when it is close enough to be a typing mistake. */
function suggest(known: string[], option: string): string | undefined {
  const want = squash(option)
  const best = known.map(k => ({ k, d: levenshtein(want, squash(k)) })).sort((x, y) => x.d - y.d)[0]
  return best && best.d <= Math.max(1, Math.floor(want.length / 3)) ? best.k : undefined
}

/** How a key is typed on the command line: kebab case, `--no-x` for booleans; a `noX` key only as `--noX` (#5539). */
function typedNames(key: string, type: string): string[] {
  if (/^no[A-Z]/.test(key)) return [`--${key}`]
  const k = kebab(key)
  return type === 'boolean' ? [`--${k}`, `--no-${k}`] : [`--${k}`]
}

function addAliases(idx: Index, def: ArgDef, type: string): void {
  for (const a of [def.alias ?? []].flat()) idx.short.set(a, type)
}

/** The long names citty 0.2.2 reads for a key: exactly the key, its camelCase or its kebab-case form. */
function longNames(key: string): string[] {
  // a `noX` key has no kebab form: citty reads `--no-x` as `x: false` (#5539)
  return /^no[A-Z]/.test(key) ? [key, camel(key)] : [key, camel(key), kebab(key)]
}

function addArg(idx: Index, key: string, def: ArgDef): void {
  if (def.type === 'positional') return
  const type = def.type ?? 'boolean'
  for (const name of longNames(key)) {
    idx.long.set(name, type)
    // citty negates any `--no-x` into `x: false`, which is real only for a boolean `x`
    if (type === 'boolean') idx.long.set(`no-${name}`, 'boolean')
  }
  addAliases(idx, def, type)
  idx.known.push(...typedNames(key, type))
}

function indexArgs(argsDef: Record<string, ArgDef>, allowVersion: boolean): Index {
  const idx: Index = { long: new Map([['help', 'boolean']]), short: new Map([['h', 'boolean']]), known: [], findings: [] }
  if (allowVersion) {
    idx.long.set('version', 'boolean')
    idx.short.set('v', 'boolean')
  }
  for (const [key, def] of Object.entries(argsDef)) addArg(idx, key, def)
  return idx
}

function report(idx: Index, option: string): false {
  const suggestion = suggest(idx.known, option)
  idx.findings.push(suggestion ? { option, kind: 'unknown', suggestion } : { option, kind: 'unknown' })
  return false
}

/** `--name` / `--name=value`. Returns whether the next token is its value. */
function judgeLong(idx: Index, tok: string): boolean {
  const eq = tok.indexOf('=')
  const name = eq === -1 ? tok.slice(2) : tok.slice(2, eq)
  // matched exactly as typed, so `--dry-Run` is not `--dry-run` (#5554)
  const type = idx.long.get(name)
  if (type === undefined) return report(idx, `--${name}`)
  return eq === -1 && STRING_TYPES.has(type)
}

/** `-f`, `-fvalue` (glued value of a string alias), `-ab` (only when every letter is a boolean alias). */
function judgeShort(idx: Index, tok: string): boolean {
  const type = idx.short.get(tok[1]!)
  if (type !== undefined && STRING_TYPES.has(type)) return tok.length === 2
  if ([...tok.slice(1)].some(l => idx.short.get(l) !== 'boolean')) report(idx, tok.split('=')[0]!)
  return false
}

/** A string option's separate value: consumed (1), unless missing or another long option (0). */
function takeValue(idx: Index, option: string, next: string | undefined): number {
  if (next === undefined) return 0 // citty reads a trailing string option as ''
  if (!next.startsWith('--')) return 1
  idx.findings.push({ option: option.split('=')[0]!, kind: 'missing-value', value: next })
  return 0
}

/** Judge the token at `i`; returns how many tokens it used. */
function judge(idx: Index, tokens: string[], i: number): number {
  const tok = tokens[i]!
  if (!/^-[A-Za-z-]/.test(tok)) return 1 // a positional, `-`, or a value like `-5`
  const takesValue = tok.startsWith('--') ? judgeLong(idx, tok) : judgeShort(idx, tok)
  return takesValue ? 1 + takeValue(idx, tok, tokens[i + 1]) : 1
}

/**
 * Find the options in `argv` that `argsDef` (a citty `args` object) does not accept.
 * Positionals and everything after `--` are never judged.
 */
export function findUnknownOptions(
  argsDef: Record<string, ArgDef>,
  argv: string[],
  opts: FindOptions = {}
): Finding[] {
  const idx = indexArgs(argsDef, Boolean(opts.allowVersion))
  const end = argv.indexOf('--')
  const tokens = end === -1 ? argv : argv.slice(0, end)
  for (let i = 0; i < tokens.length;) i += judge(idx, tokens, i)
  return idx.findings
}

const LINE: Record<Finding['kind'], (f: Finding) => string> = {
  'unknown': f => `Unknown option ${f.option}${f.suggestion ? ` — did you mean ${f.suggestion}?` : ''}`,
  'missing-value': f => `Option ${f.option} needs a value (got ${f.value})`,
  'misplaced': f => `Unknown option ${f.option} — options go after the command name`
}

/** The message for `findings`: one line each, then where to find the options. */
export function formatUnknownOptions(findings: Finding[], usage: string): string {
  return [...findings.map(f => LINE[f.kind](f)), `Run \`${usage} --help\` to see the options.`].join('\n')
}

/** The message for `findings`, or undefined when there are none. */
function messageOf(findings: Finding[], usage: string): string | undefined {
  return findings.length ? formatUnknownOptions(findings, usage) : undefined
}

/** citty answers `--help` (anywhere) and a lone `--version` itself, before any check runs. */
function cittyHandles(argv: string[]): boolean {
  return argv.some(isHelp) || (argv.length === 1 && VERSION.has(argv[0]!))
}

/** For a bin without subcommands (crouton-seed): the message to stop with, or undefined. */
export function checkOptions(argsDef: Record<string, ArgDef>, argv: string[], bin: string): string | undefined {
  if (cittyHandles(argv)) return undefined
  return messageOf(findUnknownOptions(argsDef, argv), bin)
}

/** Where citty finds the subcommand name: the first token that is not an option, before `--`. */
function subCommandIndex(rawArgs: string[]): number {
  const end = rawArgs.indexOf('--')
  const head = end === -1 ? rawArgs : rawArgs.slice(0, end)
  const i = head.findIndex(a => !a.startsWith('-'))
  return i === -1 ? head.length : i
}

const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

function argsOf(subCommands: Record<string, SubCommand>, name: string | undefined): Record<string, ArgDef> {
  return name === undefined ? {} : subCommands[name]!.args ?? {}
}

function misplaced(options: string[]): Finding[] {
  return options.filter(a => !isHelp(a)).map(option => ({ option, kind: 'misplaced' as const }))
}

/**
 * For a bin with subcommands (crouton): the message to stop with, or undefined. An option before
 * the command name is refused; an unknown command name is left to citty's own error.
 */
export function checkCommandOptions(subCommands: Record<string, SubCommand>, rawArgs: string[], bin: string): string | undefined {
  const i = subCommandIndex(rawArgs)
  const name = rawArgs[i]
  if (name !== undefined && !has(subCommands, name)) return undefined
  const findings = [...misplaced(rawArgs.slice(0, i)), ...findUnknownOptions(argsOf(subCommands, name), rawArgs.slice(i + 1))]
  return messageOf(findings, [bin, name].filter(Boolean).join(' '))
}
