/**
 * #5554 — an option a command doesn't know is an error, never ignored.
 * T1: findUnknownOptions accepts every form citty accepts and flags the rest.
 * T4: the option lists real callers pass today give no finding against the real args.
 */
import { resolve } from 'node:path'
import { describe, it, expect, beforeAll } from 'vitest'
import { findUnknownOptions, formatUnknownOptions, checkCommandOptions, checkOptions } from '../../../lib/utils/unknown-options'

// reads the real bin/crouton-generate.js, so the args are never typed into this test
const GEN_API_REFERENCE = resolve(__dirname, '../../../../../scripts/gen-api-reference.mjs')
type Command = { name: string, args: Record<string, { type?: string, alias?: string }> }

const ARGS = {
  name: { type: 'positional' },
  dryRun: { type: 'boolean' },
  theme: { type: 'string' },
  out: { type: 'string' },
  count: { type: 'string' },
  fieldsFile: { type: 'string', alias: 'f' },
  db: { type: 'boolean' },
  noDb: { type: 'boolean' }
}

const find = (...argv: string[]) => findUnknownOptions(ARGS, argv)

describe('findUnknownOptions (T1)', () => {
  it.each([
    [['--dry-run']],
    [['--dryRun']],
    [['--theme=x']],
    [['--theme', 'x']],
    [['-fpath']],
    [['-f', 'path']],
    [['-h']],
    [['--help']],
    [['--no-db']],
    [['--noDb']],
    [['--count', '-5']],
    [['--', '--anything']],
    [['app', '--dry-run', 'more']],
    [['--theme']] // trailing string option: citty reads ''
  ])('accepts %j', (argv) => {
    expect(find(...argv)).toEqual([])
  })

  it('flags a misspelling with the closest option', () => {
    expect(find('--dryrun')).toEqual([{ option: '--dryrun', kind: 'unknown', suggestion: '--dry-run' }])
    expect(find('--them')).toEqual([{ option: '--them', kind: 'unknown', suggestion: '--theme' }])
  })

  it('flags a wrong capital after a dash — only the key, camelCase and kebab-case forms are accepted', () => {
    expect(find('--dry-Run')).toEqual([{ option: '--dry-Run', kind: 'unknown', suggestion: '--dry-run' }])
    expect(find('--no-dry-Run').map(f => f.option)).toEqual(['--no-dry-Run'])
    expect(find('--fields-File=p').map(f => f.option)).toEqual(['--fields-File'])
    expect(find('--dry-run', '--dryRun', '--no-dry-run', '--no-dryRun')).toEqual([])
  })

  it('flags --no-x unless x is a boolean option', () => {
    expect(find('--no-foo').map(f => f.option)).toEqual(['--no-foo'])
    expect(find('--no-theme').map(f => f.option)).toEqual(['--no-theme'])
  })

  it('flags a string option whose value is another long option as missing-value', () => {
    // the would-be value is still judged itself, so a misspelled one is reported too
    expect(find('--theme', '--dryrun')).toEqual([
      { option: '--theme', kind: 'missing-value', value: '--dryrun' },
      { option: '--dryrun', kind: 'unknown', suggestion: '--dry-run' }
    ])
    expect(find('--out', '--dry-run')).toEqual([{ option: '--out', kind: 'missing-value', value: '--dry-run' }])
    expect(find('--theme=--v')).toEqual([])
  })

  it('accepts -v / --version only with allowVersion', () => {
    expect(find('-v').map(f => f.option)).toEqual(['-v'])
    expect(find('--version').map(f => f.option)).toEqual(['--version'])
    expect(findUnknownOptions(ARGS, ['-v', '--version'], { allowVersion: true })).toEqual([])
  })

  it('gives no suggestion when nothing is close', () => {
    expect(find('--not-an-option')).toEqual([{ option: '--not-an-option', kind: 'unknown' }])
  })

  it('formats one line per finding plus the help hint', () => {
    const msg = formatUnknownOptions(find('--dryrun', '--out', '--dry-run'), 'crouton init')
    expect(msg).toBe([
      'Unknown option --dryrun — did you mean --dry-run?',
      'Option --out needs a value (got --dry-run)',
      'Run `crouton init --help` to see the options.'
    ].join('\n'))
  })
})

describe('checkCommandOptions / checkOptions (the bins\' entry points)', () => {
  const SUBS = { init: { args: ARGS }, doctor: {} }

  it('judges the options after the command name against that command', () => {
    expect(checkCommandOptions(SUBS, ['init', 'app', '--dry-run'], 'crouton')).toBeUndefined()
    expect(checkCommandOptions(SUBS, ['init', 'app', '--dryrun'], 'crouton')).toBe(
      'Unknown option --dryrun — did you mean --dry-run?\nRun `crouton init --help` to see the options.'
    )
    expect(checkCommandOptions(SUBS, ['doctor', '--nonsense'], 'crouton')).toContain('--nonsense')
  })

  it('refuses any option before the command name, except --help', () => {
    expect(checkCommandOptions(SUBS, ['--dry-run', 'init', 'app'], 'crouton')).toContain('options go after the command name')
    expect(checkCommandOptions(SUBS, ['--version', 'init', 'app'], 'crouton')).toContain('--version')
    expect(checkCommandOptions(SUBS, ['-h', 'init'], 'crouton')).toBeUndefined()
  })

  it('leaves an unknown command name to citty', () => {
    expect(checkCommandOptions(SUBS, ['frobnicate', '--x'], 'crouton')).toBeUndefined()
    expect(checkCommandOptions(SUBS, ['toString'], 'crouton')).toBeUndefined()
  })

  it('checkOptions leaves --help and a lone --version to citty', () => {
    const SEED = { db: { type: 'string' }, remote: { type: 'boolean' } }
    expect(checkOptions(SEED, ['--remot', '--help'], 'crouton-seed')).toBeUndefined()
    expect(checkOptions(SEED, ['--version'], 'crouton-seed')).toBeUndefined()
    expect(checkOptions(SEED, ['--db', 'x', '--remote'], 'crouton-seed')).toBeUndefined()
    expect(checkOptions(SEED, ['--db', 'x', '--remot'], 'crouton-seed')).toContain('did you mean --remote?')
  })
})

describe('real callers pass (T4)', () => {
  const commands = new Map<string, Command>()
  beforeAll(async () => {
    const { cliCommandsOf } = await import(GEN_API_REFERENCE) as { cliCommandsOf: () => Command[] }
    for (const c of cliCommandsOf()) commands.set(c.name, c)
  })

  it('config --force (e2e.yml, app-collection-drift.mjs)', () => {
    expect(findUnknownOptions(commands.get('config')!.args, ['--force'])).toEqual([])
  })

  it('generate as the crouton-mcp connector calls it', () => {
    const argv = ['L', 'C', '--fields-file=p', '--dialect=sqlite', '--hierarchy', '--noTranslations', '--force', '--dry-run', '--noDb']
    expect(findUnknownOptions(commands.get('generate')!.args, argv)).toEqual([])
  })
})
