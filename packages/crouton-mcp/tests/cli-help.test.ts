import { describe, it, expect } from 'vitest'
import { cliHelpInputSchema, handleCliHelp } from '../src/tools/cli-help.js'
import { runCli } from '../src/utils/cli.js'

const commandOptions = cliHelpInputSchema.command.unwrap().options.filter(c => c !== 'all')
const allOptions = cliHelpInputSchema.command.unwrap().options

const HELP_PATTERNS = [/`crouton (\S+?)[\s`]/g, /^crouton (\S+)/gm, /^#+ crouton (\S+)/gm]
const TABLE_ROW = /^\| `([\w-]+)` \|/gm

function captures(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(m => m[1]!)
}

function namesInHelp(help: string): string[] {
  return HELP_PATTERNS.flatMap(p => captures(help, p))
}

function collectCommandNames(): Set<string> {
  const allHelp = handleCliHelp({ command: 'all' }).help
  const fromHelpTexts = allOptions.flatMap(o => namesInHelp(handleCliHelp({ command: o }).help))
  return new Set([...commandOptions, ...captures(allHelp, TABLE_ROW), ...fromHelpTexts])
}

// No mocks: T3 reads the command list from the real generator's --help.
describe('cli_help', () => {
  // covers: T3
  it('names only commands the real generator knows', async () => {
    const result = await runCli(['--help'])
    const match = result.output.match(/USAGE crouton ([\w|-]+)/)
    expect(match, `no USAGE line in:\n${result.output}`).toBeTruthy()
    const known = new Set(match![1]!.split('|'))

    const names = collectCommandNames()
    expect(names.size).toBeGreaterThan(0)
    const unknown = [...names].filter(n => !known.has(n))
    expect(unknown).toEqual([])
  }, 60_000)

  // covers: T4
  it('never mentions pg', () => {
    for (const option of allOptions) {
      const help = handleCliHelp({ command: option }).help
      expect(help, `help for ${option}`).not.toMatch(/\bpg\b/i)
    }
  })
})
