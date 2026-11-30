/**
 * What a site offers for page content (#4606): its page types and the editor
 * blocks a page can hold, each with a name, a one-line description and the
 * fields it takes. Plain functions of their inputs, so they are testable
 * without Nitro; `deps.ts` feeds them the real registries:
 *
 * - **Page types** — `appConfig.croutonApps[*].pageTypes` (crouton-pages and
 *   every package that adds one, e.g. bookings) plus `layer:collection-detail`
 *   for each publishable collection — the same ids `create_page` accepts
 *   (`page-types.ts`). Names/descriptions are often i18n keys; `messages`
 *   (the layers' English locale strings, read at build time) turns them into text.
 * - **Editor blocks** — crouton-pages' core block registry (`blockRegistry`,
 *   reached through the build-time virtual `#crouton-mcp-toolkit/page-blocks`)
 *   plus every package block in `appConfig.croutonBlocks` (charts, maps, …),
 *   plus the editor's built-in text nodes (TipTap StarterKit, which the editor
 *   always loads — a fixed library set, not a package registry).
 */
import type { PageTypeAppConfig } from './page-types'

// ─── inputs ─────────────────────────────────────────────────────────────────

/** A block field as crouton-pages / `CroutonBlockPropertySchema` declares it. */
export interface CatalogBlockField {
  name: string
  type: string
  label?: string
  description?: string
  required?: boolean
  options?: Array<{ label?: string, value: string }>
  defaultValue?: unknown
}

/** A block definition: crouton-pages `BlockDefinition` or `CroutonBlockDefinition`. */
export interface CatalogBlockDefinition {
  type: string
  name: string
  description?: string
  category?: string
  defaultAttrs?: Record<string, unknown>
  schema?: CatalogBlockField[]
}

/** A page type config field (`CroutonPageTypeConfigField`). */
interface PageTypeConfigField {
  name: string
  type: string
  label?: string
  required?: boolean
  default?: unknown
}

interface PageTypeDefinition {
  id: string
  name?: string
  description?: string
  icon?: string
  configSchema?: PageTypeConfigField[]
}

export interface PageCatalogAppConfig extends PageTypeAppConfig {
  croutonApps?: Record<string, { id: string, pageTypes?: PageTypeDefinition[] } | undefined>
  croutonBlocks?: Record<string, CatalogBlockDefinition | undefined>
}

// ─── outputs ────────────────────────────────────────────────────────────────

export interface CatalogField {
  name: string
  type: string
  label?: string
  description?: string
  required?: boolean
  options?: string[]
  default?: unknown
}

export interface CatalogPageType {
  /** The id `create_page` takes as `pageType`. */
  id: string
  name: string
  description: string
  icon?: string
  fields: CatalogField[]
}

export interface CatalogEditorBlock {
  /** The TipTap node `type` to put in `blocks`. */
  type: string
  name: string
  description: string
  /** `text` (built-in), `pages` (crouton-pages core) or `package` (added by a package). */
  source: 'text' | 'pages' | 'package'
  category?: string
  /** The node's `attrs` (for text nodes: what goes in `attrs` / `content`). */
  fields: CatalogField[]
  /** A ready-to-use node for `create_page` / `edit_page`. */
  example: Record<string, unknown>
  /** Set when another tool places this block instead. */
  useTool?: string
}

export interface PageCatalog {
  pageTypes: CatalogPageType[]
  blocks: CatalogEditorBlock[]
}

// ─── page types ─────────────────────────────────────────────────────────────

/** `messages[key]` when the value is a known i18n key, else the value itself. */
function text(value: string | undefined, messages: Record<string, string>): string {
  if (!value) return ''
  return messages[value] ?? value
}

/** The object without its `undefined` keys (so the listing only shows what is set). */
function compact<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T
}

function pageTypeField(f: PageTypeConfigField): CatalogField {
  return compact({ name: f.name, type: f.type, label: f.label, required: f.required, default: f.default })
}

/**
 * The site's page types, in the order `registeredPageTypes` lists them: every
 * app's pageTypes (`appId:typeId`), then one `layer:collection-detail` per
 * publishable collection. `fields` are the type's `configSchema` (the page's `config`).
 */
export function catalogPageTypes(config: PageCatalogAppConfig, messages: Record<string, string> = {}): CatalogPageType[] {
  const fromApps = Object.values(config.croutonApps ?? {}).flatMap(app =>
    (app?.pageTypes ?? []).map(pt => ({
      id: `${app!.id}:${pt.id}`,
      name: text(pt.name, messages) || pt.id,
      description: text(pt.description, messages),
      ...(pt.icon ? { icon: pt.icon } : {}),
      fields: (pt.configSchema ?? []).map(pageTypeField)
    }))
  )
  const fromCollections = Object.entries(config.croutonCollections ?? {})
    .filter(([, cfg]) => cfg?.publishable)
    .map(([name, cfg]) => ({
      id: `${cfg?.layer || 'app'}:${name}-detail`,
      name: `${name} detail`,
      description: `Shows one published item of the ${name} collection`,
      fields: []
    }))
  const seen = new Set<string>()
  return [...fromApps, ...fromCollections].filter(pt => !seen.has(pt.id) && seen.add(pt.id))
}

// ─── editor blocks ──────────────────────────────────────────────────────────

/** The editor's built-in text nodes (TipTap StarterKit — always loaded by the page editor). */
const TEXT_NODES: CatalogEditorBlock[] = [
  {
    type: 'paragraph',
    name: 'Paragraph',
    description: 'A paragraph of text; content is text nodes (marks: bold, italic, link, …)',
    source: 'text',
    fields: [{ name: 'content', type: 'text nodes' }],
    example: { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }
  },
  {
    type: 'heading',
    name: 'Heading',
    description: 'A heading; attrs.level 1–6, content is text nodes',
    source: 'text',
    fields: [{ name: 'level', type: 'number', required: true, options: ['1', '2', '3', '4', '5', '6'] }, { name: 'content', type: 'text nodes' }],
    example: { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] }
  },
  {
    type: 'bulletList',
    name: 'Bullet list',
    description: 'A bulleted list; content is listItem nodes, each holding paragraphs',
    source: 'text',
    fields: [{ name: 'content', type: 'listItem nodes' }],
    example: { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Item' }] }] }] }
  },
  {
    type: 'orderedList',
    name: 'Numbered list',
    description: 'A numbered list; content is listItem nodes, each holding paragraphs',
    source: 'text',
    fields: [{ name: 'content', type: 'listItem nodes' }],
    example: { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Step' }] }] }] }
  },
  {
    type: 'blockquote',
    name: 'Quote',
    description: 'A quote; content is paragraphs',
    source: 'text',
    fields: [{ name: 'content', type: 'paragraph nodes' }],
    example: { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Quote' }] }] }
  },
  {
    type: 'codeBlock',
    name: 'Code',
    description: 'A block of code shown as written; content is one text node (newlines kept)',
    source: 'text',
    fields: [{ name: 'language', type: 'text' }, { name: 'content', type: 'text node' }],
    example: { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'code' }] }
  },
  {
    type: 'horizontalRule',
    name: 'Divider',
    description: 'A horizontal line',
    source: 'text',
    fields: [],
    example: { type: 'horizontalRule' }
  }
]

/** The built-in text node types (`paragraph`, `heading`, …). */
export const TEXT_NODE_TYPES: readonly string[] = TEXT_NODES.map(n => n.type)

/** Blocks another tool places (they need a checked layout, not raw attrs). */
const PLACED_BY: Record<string, string> = { paneBlock: 'add_layout' }

/** A select field's option values; undefined when it has none. */
function optionValues(options: CatalogBlockField['options']): string[] | undefined {
  return options?.length ? options.map(o => o.value) : undefined
}

function blockField(f: CatalogBlockField): CatalogField {
  return compact({
    name: f.name,
    type: f.type,
    label: f.label,
    description: f.description,
    required: f.required,
    options: optionValues(f.options),
    default: f.defaultValue
  })
}

function catalogBlock(def: CatalogBlockDefinition, source: 'pages' | 'package'): CatalogEditorBlock {
  return compact({
    type: def.type,
    name: def.name,
    description: def.description ?? '',
    source,
    category: def.category,
    fields: (def.schema ?? []).map(blockField),
    example: { type: def.type, attrs: { ...def.defaultAttrs } },
    useTool: PLACED_BY[def.type]
  })
}

const isBlock = (def: CatalogBlockDefinition | undefined): def is CatalogBlockDefinition => Boolean(def?.type)

/** Push each new block of `defs` onto `out`; a type already listed is skipped. */
function appendBlocks(
  out: CatalogEditorBlock[],
  seen: Set<string>,
  defs: Record<string, CatalogBlockDefinition | undefined>,
  source: 'pages' | 'package'
): void {
  for (const def of Object.values(defs).filter(isBlock)) {
    if (seen.has(def.type)) continue
    seen.add(def.type)
    out.push(catalogBlock(def, source))
  }
}

/**
 * The editor blocks a page can hold: the built-in text nodes, crouton-pages'
 * core blocks (`core`), then the package blocks (`addons`, from `croutonBlocks`).
 * A package block with the same type as an earlier one is skipped (the editor
 * registers one node per name).
 */
export function catalogEditorBlocks(
  core: Record<string, CatalogBlockDefinition | undefined>,
  addons: Record<string, CatalogBlockDefinition | undefined> = {}
): CatalogEditorBlock[] {
  const out: CatalogEditorBlock[] = [...TEXT_NODES]
  const seen = new Set(out.map(b => b.type))
  appendBlocks(out, seen, core, 'pages')
  appendBlocks(out, seen, addons, 'package')
  return out
}

/** Both lists for one site. */
export function buildPageCatalog(
  config: PageCatalogAppConfig,
  coreBlocks: Record<string, CatalogBlockDefinition | undefined>,
  messages: Record<string, string> = {}
): PageCatalog {
  return {
    pageTypes: catalogPageTypes(config, messages),
    blocks: catalogEditorBlocks(coreBlocks, config.croutonBlocks ?? {})
  }
}
