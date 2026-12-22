/**
 * Field types loaded from package manifests via the CLI manifest-loader.
 *
 * Call loadFieldTypes() during server startup before handling requests.
 * Functions like isValidFieldType() and getFieldTypeReference() use
 * the loaded data (with a generated snapshot fallback if manifests are unavailable).
 */

import { createJiti } from 'jiti'
import type { FieldTypeMapping } from '@fyit/crouton-core/shared/manifest'
import { FIELD_TYPES_SNAPSHOT } from './field-types.snapshot.js'

// One type, owned by the manifest system — not a copy (#2910).
export type { FieldTypeMapping }

// Mutable state — populated by loadFieldTypes() at startup
export let FIELD_TYPES: Record<string, FieldTypeMapping> = { ...FIELD_TYPES_SNAPSHOT }
export let VALID_FIELD_TYPES: string[] = Object.keys(FIELD_TYPES_SNAPSHOT)

// The generator's field-name rule (crouton-cli `fieldNameProblem`), loaded by loadFieldTypes() — never copied.
let _fieldNameProblem: ((name: unknown) => string | null) | null = null

/**
 * Initialize field types from package manifests.
 * Must be called during server startup before handling requests.
 */
export async function loadFieldTypes(): Promise<void> {
  const jiti = createJiti(import.meta.url, { interopDefault: true })

  // Own try: a manifest-discovery failure must not also drop the name rule.
  try {
    const lf = await jiti.import('@fyit/crouton-cli/lib/utils/load-fields') as {
      fieldNameProblem: (name: unknown) => string | null
    }
    _fieldNameProblem = lf.fieldNameProblem
  }
  catch {
    console.error('[crouton-mcp] Field-name rule unavailable, field names will not be checked')
  }

  try {
    const loader = await jiti.import('@fyit/crouton-cli/lib/utils/manifest-loader') as {
      discoverManifests: (rootDir?: string) => Promise<unknown[]>
      getTypeMapping: (manifests: unknown[]) => Record<string, FieldTypeMapping>
    }

    const manifests = await loader.discoverManifests()

    const loaded = loader.getTypeMapping(manifests)
    if (Object.keys(loaded).length > 0) {
      FIELD_TYPES = loaded
      VALID_FIELD_TYPES = Object.keys(loaded)
    }

    console.error(`[crouton-mcp] Loaded ${Object.keys(FIELD_TYPES).length} field types from ${manifests.length} manifests`)
  }
  catch {
    console.error('[crouton-mcp] Manifest loader unavailable, using fallback field types')
  }
}

/**
 * The generator's field-name rule: returns why a name can't be generated, or null when it can.
 * null (no rule) when the crouton CLI could not be loaded.
 */
export function getFieldNameRule(): ((name: unknown) => string | null) | null {
  return _fieldNameProblem
}

export function isValidFieldType(type: string): boolean {
  return VALID_FIELD_TYPES.includes(type)
}

export function getFieldTypeReference(): string {
  const lines = ['# Field Types Reference', '']
  lines.push('| Type | Zod Validation | TypeScript | Default |')
  lines.push('|------|----------------|------------|---------|')

  for (const [type, mapping] of Object.entries(FIELD_TYPES)) {
    lines.push(`| ${type} | \`${mapping.zod}\` | \`${mapping.tsType}\` | \`${mapping.default}\` |`)
  }

  lines.push('')
  lines.push('## Usage in Schema')
  lines.push('')
  lines.push('```json')
  lines.push('{')
  lines.push('  "fieldName": {')
  lines.push('    "type": "string",')
  lines.push('    "meta": {')
  lines.push('      "required": true,')
  lines.push('      "maxLength": 255')
  lines.push('    }')
  lines.push('  }')
  lines.push('}')
  lines.push('```')

  return lines.join('\n')
}
