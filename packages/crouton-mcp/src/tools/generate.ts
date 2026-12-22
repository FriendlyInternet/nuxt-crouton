/**
 * Generate Collection Tool
 * Wraps the crouton CLI for collection generation
 */

import { z } from 'zod'
import {
  execCrouton,
  combinedOutput,
  writeTempSchema,
  cleanupTempSchema,
  buildGenerateArgs,
  type GenerateOptions
} from '../utils/cli.js'

export interface GenerateCollectionInput {
  layer: string
  collection: string
  schema: Record<string, unknown>
  options?: GenerateOptions
}

export interface GenerateResult {
  success: boolean
  command: string
  output: string
  error?: string
  /** The collection folder the generator wrote; absent on failure or dry run. */
  generatedPath?: string
  dryRun: boolean
}

// The generator pluralises the collection name, so the folder is read from
// its own success line rather than guessed here.
const SUCCESS_LINE = /Successfully generated collection '([^']+)' in layer '([^']+)'/

/**
 * Handle generate_collection tool call
 */
export async function handleGenerateCollection(
  input: GenerateCollectionInput
): Promise<GenerateResult> {
  const { layer, collection, schema, options = {} } = input

  // Write schema to temp file
  const schemaPath = await writeTempSchema(schema)

  try {
    // Build CLI arguments
    const args = buildGenerateArgs(layer, collection, schemaPath, options)

    // Execute crouton CLI
    const command = `npx crouton-generate ${args.join(' ')}`
    const result = await execCrouton(args)
    const output = combinedOutput(result)
    const dryRun = options.dryRun ?? false

    if (result.exitCode !== 0) {
      return {
        success: false,
        command,
        output,
        error: result.stderr || 'Generation failed with unknown error',
        dryRun
      }
    }

    const match = dryRun ? null : output.match(SUCCESS_LINE)
    return {
      success: true,
      command,
      output,
      ...(match ? { generatedPath: `layers/${match[2]}/collections/${match[1]}/` } : {}),
      dryRun
    }
  } finally {
    // Clean up temp schema file
    await cleanupTempSchema(schemaPath)
  }
}

export const generateCollectionInputSchema = {
  layer: z.string().describe('Target layer name (e.g., \'shop\', \'blog\', \'core\')'),
  collection: z.string().describe('Collection name in singular form (e.g., \'product\', \'post\')'),
  schema: z.record(z.string(), z.any()).describe('The validated schema object'),
  options: z
    .object({
      dialect: z.enum(['sqlite']).optional().describe('Database dialect (only sqlite is supported)'),
      hierarchy: z
        .boolean()
        .optional()
        .describe('Enable hierarchy support (parentId, path, depth, order)'),
      noTranslations: z.boolean().optional().describe('Skip translation fields'),
      force: z.boolean().optional().describe('Overwrite existing files'),
      dryRun: z.boolean().optional().describe('Preview without writing files'),
      noDb: z.boolean().optional().describe('Skip database table creation')
    })
    .optional()
    .describe('Generation options')
}

export const generateCollectionToolDefinition = {
  name: 'generate_collection',
  description: `Generate a collection from a validated schema.
Creates CRUD files, API endpoints, database schema, and components.
IMPORTANT: Always validate the schema first with validate_schema.`
}
