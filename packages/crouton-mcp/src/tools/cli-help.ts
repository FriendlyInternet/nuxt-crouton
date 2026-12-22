import { z } from 'zod'

export const cliHelpInputSchema = {
  command: z.enum(['generate', 'config', 'rollback', 'init', 'all']).optional().describe('Specific command to get help for, or "all" for complete reference')
}

export const cliHelpToolDefinition = {
  name: 'cli_help',
  description: 'Get help and usage information for Crouton CLI commands'
}

const HELP_CONTENT: Record<string, string> = {
  generate: `## crouton generate

Generate a new CRUD collection.

**Usage:**
\`\`\`bash
crouton generate <layer> <collection> [options]
\`\`\`

**Arguments:**
- \`layer\` - Target layer name (e.g., "shop", "blog")
- \`collection\` - Collection name (e.g., "products", "posts")

**Options:**
| Option | Description |
|--------|-------------|
| \`--fields-file <path>\` | Path to schema JSON file |
| \`--dialect <sqlite>\` | Database dialect (only sqlite is supported; default: sqlite) |
| \`--hierarchy\` | Enable tree structure |
| \`--force\` | Overwrite existing files |
| \`--no-translations\` | Skip i18n fields |
| \`--dry-run\` | Preview without writing |

**Example:**
\`\`\`bash
crouton generate shop products --fields-file=./schemas/products.json --dialect=sqlite
\`\`\``,

  config: `## crouton config

Generate collections from a config file.

**Usage:**
\`\`\`bash
crouton config [path] [options]
\`\`\`

**Arguments:**
- \`path\` - Path to config file (default: ./crouton.config.js)

**Options:**
| Option | Description |
|--------|-------------|
| \`--only <name>\` | Generate only specified collection |

**Config File Format:**
\`\`\`javascript
export default {
  dialect: 'sqlite',
  collections: [
    { name: 'products', fieldsFile: './schemas/products.json' }
  ],
  targets: [
    { layer: 'shop', collections: ['products'] }
  ]
}
\`\`\``,

  rollback: `## crouton rollback

Remove a generated collection.

**Usage:**
\`\`\`bash
crouton rollback <layer> <collection>
\`\`\`

**Arguments:**
- \`layer\` - Layer containing the collection
- \`collection\` - Collection to remove

**Flags:**
- \`--dry-run\` - Preview only, never asks
- \`--keep-files\` - Keep files, remove only the wiring
- \`--drop-table\` - Also write a DROP TABLE migration
- \`--force\` - Skip the question (needed outside a terminal)

**Related commands:**
- \`crouton rollback-bulk\` - Bulk operations`,

  init: `## crouton init

Create a new crouton app end-to-end (scaffold → generate → doctor → summary).

**Usage:**
\`\`\`bash
crouton init <name> [options]
\`\`\`

**Arguments:**
- \`name\` - App name (required)

**Options:**
| Option | Description |
|--------|-------------|
| \`--features <list>\` | Comma-separated feature names (e.g., bookings,pages,editor) |
| \`--theme <name>\` | Theme to wire into extends (e.g., ko) |
| \`--poc\` | Scaffold into pocs/<name> instead of apps/<name> |
| \`--site\` | Small public site (one team, one locale) |
| \`--out <dir>\` | Explicit target directory |
| \`--dryRun\` | Preview what will be generated without writing files |`,

  all: `# Crouton CLI Reference

## Commands

| Command | Description |
|---------|-------------|
| \`generate\` | Generate a new collection |
| \`config\` | Generate from config file |
| \`rollback\` | Remove a collection |
| \`rollback-bulk\` | Remove several collections at once |
| \`init\` | Create a new crouton app |
| \`doctor\` | Check an app for problems |

## Quick Examples

\`\`\`bash
# Generate a collection
crouton generate shop products --fields-file=./products.json

# Generate from config
crouton config ./crouton.config.js

# Preview before generating
crouton generate shop products --fields-file=./products.json --dry-run

# Remove a collection
crouton rollback shop products
\`\`\`

Use \`cli_help\` with a specific command for detailed options.`
}

export function handleCliHelp(args: { command?: string }): { help: string } {
  const command = args.command || 'all'
  const help = HELP_CONTENT[command]

  if (!help) {
    return {
      help: `Unknown command: ${command}. Available: ${Object.keys(HELP_CONTENT).join(', ')}`
    }
  }

  return { help }
}
