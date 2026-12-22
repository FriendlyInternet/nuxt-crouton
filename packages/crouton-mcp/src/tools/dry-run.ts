import { z } from 'zod'
import { runCli } from '../utils/cli.js'

export const dryRunInputSchema = {
  layer: z.string().describe('Target layer name'),
  collection: z.string().describe('Collection name'),
  schema: z.string().describe('Schema JSON as a string'),
  dialect: z.enum(['sqlite']).optional().describe('Database dialect (only sqlite is supported; omit to use the generator default)')
}

export const dryRunToolDefinition = {
  name: 'dry_run',
  description: 'Preview what files would be generated without actually writing them. Use this before generate_collection to verify the output.'
}

export async function handleDryRun(args: {
  layer: string
  collection: string
  schema: string
  dialect?: 'sqlite'
}): Promise<{ success: boolean, preview: string, files?: string[], error?: string }> {
  try {
    // Write schema to temp file
    const fs = await import('node:fs/promises')
    const path = await import('node:path')
    const os = await import('node:os')

    const tempDir = os.tmpdir()
    const schemaPath = path.join(tempDir, `crouton-schema-${Date.now()}.json`)
    await fs.writeFile(schemaPath, args.schema)

    // Run CLI with --dry-run
    const cliArgs = [
      'generate',
      args.layer,
      args.collection,
      '--fields-file', schemaPath,
      '--dry-run'
    ]
    if (args.dialect) {
      cliArgs.push('--dialect', args.dialect)
    }

    const result = await runCli(cliArgs)

    // Clean up temp file
    await fs.unlink(schemaPath).catch(() => {})

    if (result.success) {
      // The generator lists each file as "• <path>" at column 0; indented
      // "   • …" lines are notes, and "• Would …" lines are steps, not files.
      const files = result.output
        .split('\n')
        .filter(line => /^• /.test(line))
        .map(line => line.replace(/^• /, '').trim())
        .filter(line => !line.startsWith('Would'))
        .map(line => line.replace(/\s+\[PLACEHOLDER\]$/, '').replace(/\s+\([^)]*\)$/, ''))

      return {
        success: true,
        preview: result.output,
        files
      }
    } else {
      return {
        success: false,
        preview: result.output,
        error: result.error
      }
    }
  } catch (error) {
    return {
      success: false,
      preview: '',
      error: error instanceof Error ? error.message : 'Unknown error'
    }
  }
}
