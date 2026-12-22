/**
 * CLI execution utilities for running crouton commands
 */

import { execFile } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import { writeFile, unlink, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

const execFileAsync = promisify(execFile)

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface GenerateOptions {
  dialect?: 'sqlite'
  hierarchy?: boolean
  noTranslations?: boolean
  force?: boolean
  dryRun?: boolean
  noDb?: boolean
}

/**
 * Execute a crouton CLI command
 */
export async function execCrouton(
  args: string[],
  options: { timeout?: number, cwd?: string } = {}
): Promise<ExecResult> {
  const { timeout = 60000, cwd = process.cwd() } = options

  try {
    // execFile, not exec: arguments reach the CLI as-is, never through a shell,
    // so a layer or collection name cannot run commands.
    // CONSOLA_LEVEL=3 keeps the CLI's info/warn lines (e.g. "Removed …") that
    // consola would otherwise hide in a non-TTY or test environment.
    const { stdout, stderr } = await execFileAsync('npx', ['crouton-generate', ...args], {
      timeout,
      cwd,
      env: { ...process.env, FORCE_COLOR: '0', CONSOLA_LEVEL: '3' }
    })

    return {
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode: 0
    }
  } catch (error: unknown) {
    const execError = error as { stdout?: string, stderr?: string, code?: number }
    return {
      stdout: execError.stdout?.trim() || '',
      stderr: execError.stderr?.trim() || String(error),
      exitCode: execError.code || 1
    }
  }
}

/**
 * Join stdout and stderr (the CLI writes warnings such as rollback's
 * "Would remove …" lines to stderr) and strip colour codes.
 */
export function combinedOutput(result: Pick<ExecResult, 'stdout' | 'stderr'>): string {
  return stripVTControlCharacters(
    [result.stdout, result.stderr].filter(part => part && part.length > 0).join('\n')
  )
}

/**
 * Write a schema to a temporary file and return the path
 */
export async function writeTempSchema(schema: Record<string, unknown>): Promise<string> {
  const tempDir = join(tmpdir(), 'crouton-mcp')
  await mkdir(tempDir, { recursive: true })

  const filename = `schema-${randomUUID()}.json`
  const filepath = join(tempDir, filename)

  await writeFile(filepath, JSON.stringify(schema, null, 2), 'utf-8')

  return filepath
}

/**
 * Clean up a temporary schema file
 */
export async function cleanupTempSchema(filepath: string): Promise<void> {
  try {
    await unlink(filepath)
  } catch {
    // Ignore errors - file may already be deleted
  }
}

/**
 * Build CLI arguments for generate command
 */
export function buildGenerateArgs(
  layer: string,
  collection: string,
  schemaPath: string,
  options: GenerateOptions = {}
): string[] {
  const args = ['generate', layer, collection, `--fields-file=${schemaPath}`]

  if (options.dialect) {
    args.push(`--dialect=${options.dialect}`)
  }

  if (options.hierarchy) {
    args.push('--hierarchy')
  }

  if (options.noTranslations) {
    args.push('--noTranslations')
  }

  if (options.force) {
    args.push('--force')
  }

  if (options.dryRun) {
    args.push('--dry-run')
  }

  if (options.noDb) {
    args.push('--noDb')
  }

  return args
}

/**
 * Simple CLI runner for tools - returns success/output/error format
 */
export async function runCli(
  args: string[],
  options: { timeout?: number, cwd?: string } = {}
): Promise<{ success: boolean, output: string, error?: string }> {
  const result = await execCrouton(args, options)

  return {
    success: result.exitCode === 0,
    output: combinedOutput(result),
    error: result.exitCode !== 0 ? result.stderr : undefined
  }
}
