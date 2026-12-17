// The docs assistant's own texts (tools, resources, prompts under server/mcp/, and the example
// schemas get_example_schema serves) name only what exists today (#5358). The docs pages were
// rewritten in #3163; these texts were not, and kept teaching a command, YAML schemas, components
// and composables that do not exist.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { EXAMPLE_SCHEMAS } from '../server/utils/example-schemas'

const docsRoot = fileURLToPath(new URL('..', import.meta.url))
const mcpDir = join(docsRoot, 'server/mcp')
const contentDir = join(docsRoot, 'content')
const cliBin = join(docsRoot, '../packages/crouton-cli/bin/crouton-generate.js')

function filesUnder(dir: string, ext: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) return filesUnder(p, ext)
    return p.endsWith(ext) ? [p] : []
  })
}

// The ban covers what the connector serves, not code comments (`//`, `/*`, `/**`, ` * `, ` */`).
// Not any line starting with `*`: served text like `**Description**` starts with one.
const COMMENT = /^\s*(\/\/|\/\*|\*(\s|\/|$))/

interface Line { file: string, line: number, text: string }

/** Every non-comment line of a file, with its repo-relative name and 1-based line number. */
function servedLines(file: string): Line[] {
  const name = relative(docsRoot, file)
  return readFileSync(file, 'utf8').split('\n')
    .map((text, i) => ({ file: name, line: i + 1, text }))
    .filter(l => !COMMENT.test(l.text))
}

const SCANNED_FILES = [...filesUnder(mcpDir, '.ts'), join(docsRoot, 'server/utils/example-schemas.ts')]
const LINES = SCANNED_FILES.flatMap(servedLines)

// Every string is in a file under docs/server/mcp/ (or server/utils/example-schemas.ts) on main and is false.
const MCP_BANNED = [
  'crouton <layer>', '--fields-file', // validate-schema.ts:54, get-example-schema.ts:52 — no such command
  'type: select', 'yaml', 'pnpm crouton generate', 'PUT, DELETE', // overview.ts:44,35,55,29
  'nuxt-crouton-cli', 'helpers.mjs', 'DB (Drizzle)', // field-types.ts:5,20,24
  'VARCHAR', // crouton-assistant.ts:87, schema-designer.ts:27 — SQLite TEXT
  'DATABASE_URL', 'Layer not found', '[layer]-[collection]', // troubleshooter.ts:54,39,45
  'excerpts', // search-docs.ts:5 — returns title, path, description
  '"/getting-started"' // get-page.ts:8, getting-started.ts:22 — returns the .navigation stub
]
const MCP_BANNED_NAMES = [ // whole word; none exists in packages/
  'useCollectionForm', 'useCollectionTable', 'useCollectionFilters', 'useCollectionSearch', 'useInfiniteCollection',
  'useCreateItem', 'useUpdateItem', 'useDeleteItem', 'useBulkOperation', 'useRelatedItems', 'useParentItem',
  'useChildItems', 'useProducts', 'CroutonModal', 'CroutonCreateModal', 'CroutonEditModal', 'CroutonDeleteConfirm',
  'CroutonPagination', 'CroutonFilters', 'CroutonFormField', 'CroutonRepeater', 'CroutonRelationSelect',
  'CroutonPage', 'CroutonCard', 'CroutonEmpty'
]

const SECTIONS = ['getting-started', 'fundamentals', 'generation', 'patterns', 'customization', 'features', 'advanced', 'api-reference', 'reference', 'guides']
const PATH_RE = /(?<![\w.:-])\/[a-z0-9-]+(?:\/[a-z0-9-]+)?(?=["'`\s).,:;]|$)/g
const COMMAND_RE = /(?:\bnpx |\bpnpm (?:exec )?|`|^\s*)crouton ([a-z][\w-]*)/g
const URI_RE = /crouton:\/\/([a-z][\w-]*)/g

/**
 * The docs paths, crouton:// addresses and crouton subcommands one source line names. The texts are
 * template-literal source, so a served backtick is written backslash-backtick: unescape first.
 */
function scanLine(source: string): { paths: string[], commands: string[], uris: string[] } {
  const line = source.replace(/\\`/g, '`')
  return {
    paths: [...line.matchAll(PATH_RE)].map(m => m[0]).filter(p => SECTIONS.includes(p.split('/')[1]!)),
    commands: [...line.matchAll(COMMAND_RE)].map(m => m[1]!),
    uris: [...line.matchAll(URI_RE)].map(m => m[1]!)
  }
}

/** Every docs page path: strip `^\d+\.` from each segment and `.md`; `index` is its folder. */
function docsPages(): Set<string> {
  return new Set(filesUnder(contentDir, '.md').map((f) => {
    const segments = relative(contentDir, f).replace(/\.md$/, '').split('/').map(s => s.replace(/^\d+\./, ''))
    if (segments[segments.length - 1] === 'index') segments.pop()
    return `/${segments.join('/')}`
  }))
}

/** The keys of `subCommands: { … }` in the CLI entry, read as text. */
function cliSubcommands(): Set<string> {
  const src = readFileSync(cliBin, 'utf8')
  const block = src.match(/subCommands:\s*\{([^}]*)\}/)
  if (!block) throw new Error(`no subCommands block in ${cliBin}`)
  return new Set([...block[1]!.matchAll(/^\s*'?([\w-]+)'?\s*[:,]/gm)].map(m => m[1]!))
}

/** The `uri:` of every resource file. */
function resourceUris(): Set<string> {
  return new Set(filesUnder(join(mcpDir, 'resources'), '.ts').flatMap((f) => {
    const m = readFileSync(f, 'utf8').match(/^\s*uri:\s*'crouton:\/\/([\w-]+)'/m)
    return m ? [m[1]!] : []
  }))
}

describe('the connector names nothing that was removed (#5358)', () => {
  // covers: T1
  it('no served line carries a banned string', () => {
    const hits: string[] = []
    for (const l of LINES) {
      for (const banned of MCP_BANNED) {
        const found = banned === 'yaml' ? l.text.toLowerCase().includes('yaml') : l.text.includes(banned)
        if (found) hits.push(`${l.file}:${l.line} — ${banned}`)
      }
    }
    expect(hits).toEqual([])
  })

  // covers: T1
  it('no served line names a component or composable that does not exist', () => {
    const hits: string[] = []
    for (const l of LINES) {
      for (const name of MCP_BANNED_NAMES) {
        if (new RegExp(`\\b${name}\\b`).test(l.text)) hits.push(`${l.file}:${l.line} — ${name}`)
      }
    }
    expect(hits).toEqual([])
  })
})

describe('every page, address and command the connector names exists (#5358)', () => {
  const pages = docsPages()
  const subcommands = cliSubcommands()
  const uris = resourceUris()
  const scanned = LINES.map(l => ({ ...l, ...scanLine(l.text) }))
  const inFile = (suffix: string) => scanned.filter(l => l.file.endsWith(suffix))

  // covers: T1
  it('reads a real page set, subcommand list and resource list', () => {
    expect(pages.has('/getting-started/first-collection')).toBe(true)
    expect(pages.has('/getting-started')).toBe(true)
    expect(pages.has('/api-reference/field-types')).toBe(true)
    expect([...subcommands].sort()).toEqual(['add', 'config', 'db-pull', 'doctor', 'generate', 'init', 'rollback', 'rollback-bulk', 'scaffold-app'])
    expect(uris.has('overview')).toBe(true)
  })

  // covers: T1
  it('the scanner finds a planted wrong path and subcommand, and the check rejects both', () => {
    const planted = 'get_page \\`/getting-started/no-such-page\\` and \\`npx crouton frobnicate\\`'
    const s = scanLine(planted)
    expect(s.paths).toEqual(['/getting-started/no-such-page'])
    expect(s.commands).toEqual(['frobnicate'])
    expect(pages.has(s.paths[0]!)).toBe(false)
    expect(subcommands.has(s.commands[0]!)).toBe(false)
    // never mistakes an address or prose for a command
    expect(scanLine('see crouton://overview; crouton changed a lot').commands).toEqual([])
  })

  // covers: T1
  it('every docs path named is a page in docs/content', () => {
    const bad = scanned.flatMap(l => l.paths.filter(p => !pages.has(p)).map(p => `${l.file}:${l.line} — ${p}`))
    expect(bad).toEqual([])
  })

  // covers: T1
  it('every crouton:// address named is the uri of a resource', () => {
    const bad = scanned.flatMap(l => l.uris.filter(u => !uris.has(u)).map(u => `${l.file}:${l.line} — crouton://${u}`))
    expect(bad).toEqual([])
  })

  // covers: T1
  it('every crouton subcommand named is one the CLI has', () => {
    const bad = scanned.flatMap(l => l.commands.filter(c => !subcommands.has(c)).map(c => `${l.file}:${l.line} — crouton ${c}`))
    expect(bad).toEqual([])
  })

  // covers: T1
  it('each prompt and tool that sends the reader to a page names at least one', () => {
    const files = ['prompts/crouton-assistant.ts', 'prompts/schema-designer.ts', 'prompts/troubleshooter.ts', 'tools/validate-schema.ts', 'tools/get-example-schema.ts', 'tools/get-page.ts']
    const empty = files.filter(f => inFile(f).every(l => l.paths.length === 0))
    expect(empty).toEqual([])
  })

  // covers: T1
  it('each text that says how to generate names crouton config', () => {
    const files = ['tools/validate-schema.ts', 'tools/get-example-schema.ts', 'prompts/crouton-assistant.ts']
    const missing = files.filter(f => !inFile(f).some(l => l.commands.includes('config')))
    expect(missing).toEqual([])
  })
})

describe('validate_schema and get_example_schema point at npx crouton config (#5358)', () => {
  type Tool = { handler: (args: Record<string, string>) => Promise<{ content: { text: string }[] }> }
  let validateSchema: Tool
  let getExampleSchema: Tool

  beforeAll(async () => {
    vi.stubGlobal('defineMcpTool', (d: unknown) => d)
    validateSchema = (await import('../server/mcp/tools/validate-schema')).default as unknown as Tool
    getExampleSchema = (await import('../server/mcp/tools/get-example-schema')).default as unknown as Tool
  })

  // The schema from content/1.getting-started/4.first-collection.md
  const Q1 = {
    name: { type: 'string', meta: { required: true, maxLength: 200 } },
    description: { type: 'text' },
    price: { type: 'decimal', meta: { precision: 10, scale: 2 } },
    inStock: { type: 'boolean', meta: { default: true } }
  }

  // covers: T1
  it('validate_schema on the first-collection schema says valid and what to run next', async () => {
    const r = await validateSchema.handler({ schema: JSON.stringify(Q1) })
    const text = r.content[0]!.text
    expect(text).toContain('✅ **Schema is valid!**')
    expect(text).toContain('npx crouton config')
    expect(text).toContain('schemas/')
    expect(text).not.toContain('--fields-file')
    expect(text).not.toContain('crouton <layer>')
  })

  // covers: T1
  it('get_example_schema tells every example to run npx crouton config', async () => {
    for (const key of Object.keys(EXAMPLE_SCHEMAS)) {
      const text = (await getExampleSchema.handler({ example: key })).content[0]!.text
      expect(text, key).toContain('npx crouton config')
      expect(text, key).not.toContain('--fields-file')
    }
  })

  // covers: T1
  it('every example link to users is external', () => {
    const bad = Object.entries(EXAMPLE_SCHEMAS).flatMap(([ex, { schema }]) =>
      Object.entries(schema)
        .filter(([, f]) => f.refTarget === 'users' && f.refScope !== 'external')
        .map(([name]) => `${ex}.${name}`))
    expect(bad).toEqual([])
    expect(Object.values(EXAMPLE_SCHEMAS).some(({ schema }) => Object.values(schema).some(f => f.refTarget === 'users'))).toBe(true)
  })
})
