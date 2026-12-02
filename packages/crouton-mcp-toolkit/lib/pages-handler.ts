/**
 * The pages handler opt-in (#3982). Pure, so the decision is testable without
 * booting Nuxt; `module.ts` feeds it the app's layer package names.
 *
 * The handler lives in `server/mcp-pages/` — outside the `server/mcp/` folder the
 * MCP toolkit scans in every layer — so it loads ONLY when the app sets
 * `croutonMcpToolkit.pages: true` AND `croutonAuth.mcpOAuth: true` (Claude signs
 * in, #4097), and only when the packages it imports are there. It is then the
 * default handler, served at `/mcp`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Handler folder, RELATIVE to a layer's `server/`. The toolkit resolves handler
 * paths against every layer's `server/` and dedupes per layer, so a relative path
 * exists only in this layer (an absolute one would register `pages` once per layer).
 */
export const PAGES_MCP_DIR = 'mcp-pages'

const PAGES_REQUIRED_PACKAGES = ['@fyit/crouton-pages', '@fyit/crouton-collab'] as const

export interface PagesHandlerDecision {
  enabled: boolean
}

/**
 * `pages` not `true` → off. `pages: true` with crouton-pages AND crouton-collab
 * extended → on. `pages: true` with either missing → throws (fail the build
 * loudly rather than serve tools that cannot work).
 */
export function resolvePagesHandler({ pages, layerPackages }: { pages?: boolean, layerPackages: string[] }): PagesHandlerDecision {
  if (pages !== true) return { enabled: false }
  const missing = PAGES_REQUIRED_PACKAGES.filter(name => !layerPackages.includes(name))
  if (missing.length > 0) {
    throw new Error(`croutonMcpToolkit.pages needs @fyit/crouton-pages and @fyit/crouton-collab (missing: ${missing.join(', ')})`)
  }
  return { enabled: true }
}

export interface ToolkitSetupPlan {
  /** Install the MCP toolkit at all. */
  enabled: boolean
  /** Serve the generic tools at /mcp (false → the 404 gate is registered). */
  genericTools: boolean
  /** `pages: true` passed the package check AND sign-in is on. */
  pages: boolean
  /** Serve the page tools at `/mcp` (the default handler); the gate lets only `/mcp` through. */
  pagesAtRoot: boolean
  /** The app's own handler folder (#4698), when it is served. */
  appTools: { dir: string, scope: string } | null
  /** Serve the app's own tools at `/mcp` (the default handler); the gate lets only `/mcp` through. */
  appToolsAtRoot: boolean
  /** Build-time warnings module.ts prints (dev and prod). */
  warnings: string[]
}

export const PAGES_NEED_SIGN_IN_WARNING = 'croutonMcpToolkit.pages: page tools need croutonAuth.mcpOAuth (sign-in); none served'
export const APP_TOOLS_NEED_SIGN_IN_WARNING = 'croutonMcpToolkit.appTools: an app\'s tools need croutonAuth.mcpOAuth (sign-in); none served'
export const APP_TOOLS_WITH_PAGES_ERROR = 'croutonMcpToolkit.appTools cannot be combined with croutonMcpToolkit.pages: one set of tools per address — pick one'
const SIGN_IN_WITH_GENERIC_TOOLS_ERROR = 'croutonAuth.mcpOAuth cannot be combined with croutonMcpToolkit.genericTools: the generic collection tools still use member tokens — set genericTools: false'

/**
 * What module.ts should set up. `enabled` defaults to dev-only; the pages check
 * (and the layer scan behind `layerPackages`) only runs when the toolkit is on.
 * `mcpOAuth` is `croutonAuth.mcpOAuth`: the page tools are served only with it
 * (else a warning, no page tools), and it cannot be combined with the generic
 * tools (they would share `/mcp` but still take member tokens — build error).
 *
 * `appTools` (#4698): the app's own handler folder served at `/mcp` instead of
 * the page tools. Not with `pages: true` (one tool set per address), only with
 * sign-in (else a warning), and its `scope` must be one of `mcpScopes`
 * (`croutonAuth.mcpScopes`, default `['pages']`). No package check: it needs
 * neither crouton-pages nor crouton-collab.
 */
export function resolveToolkitSetup(
  config: { enabled?: boolean, genericTools?: boolean, pages?: boolean, appTools?: { dir: string, scope: string } },
  dev: boolean,
  layerPackages: () => string[],
  mcpOAuth = false,
  mcpScopes: string[] = ['pages']
): ToolkitSetupPlan {
  if (!toolkitEnabled(config.enabled, dev)) return { ...OFF_PLAN, warnings: [] }
  const genericTools = genericToolsAllowed(config.genericTools, mcpOAuth)
  if (config.appTools) return resolveAppTools(config.appTools, config.pages, genericTools, mcpOAuth, mcpScopes)
  return resolvePagesPlan(config.pages, genericTools, layerPackages, mcpOAuth)
}

const OFF_PLAN = { enabled: false, genericTools: false, pages: false, pagesAtRoot: false, appTools: null, appToolsAtRoot: false } as const

/** `enabled` unset → on in dev only. */
function toolkitEnabled(enabled: boolean | undefined, dev: boolean): boolean {
  return enabled ?? dev
}

/** Generic tools are on unless `false`; with sign-in on they are refused (build error). */
function genericToolsAllowed(genericTools: boolean | undefined, mcpOAuth: boolean): boolean {
  const on = genericTools !== false
  if (mcpOAuth && on) throw new Error(SIGN_IN_WITH_GENERIC_TOOLS_ERROR)
  return on
}

/** The `pages` branch of `resolveToolkitSetup` (toolkit on, no `appTools`). */
function resolvePagesPlan(
  pages: boolean | undefined,
  genericTools: boolean,
  layerPackages: () => string[],
  mcpOAuth: boolean
): ToolkitSetupPlan {
  const { enabled: pagesOk } = resolvePagesHandler({ pages, layerPackages: layerPackages() })
  const base = { enabled: true, genericTools, appTools: null, appToolsAtRoot: false } as const
  if (pagesOk && !mcpOAuth) return { ...base, pages: false, pagesAtRoot: false, warnings: [PAGES_NEED_SIGN_IN_WARNING] }
  return { ...base, pages: pagesOk, pagesAtRoot: pagesOk, warnings: [] }
}

/**
 * The toolkit's inputs from `croutonAuth`: the sign-in flag, and `mcpScopes`
 * (unset or empty → `['pages']`, the same fallback crouton-auth applies).
 */
export function toolkitAuthInputs(croutonAuth: { mcpOAuth?: unknown, mcpScopes?: unknown } = {}): { mcpOAuth: boolean, mcpScopes: string[] } {
  return { mcpOAuth: croutonAuth.mcpOAuth === true, mcpScopes: configuredMcpScopes(croutonAuth.mcpScopes) }
}

function configuredMcpScopes(scopes: unknown): string[] {
  return Array.isArray(scopes) && scopes.length > 0 ? scopes as string[] : ['pages']
}

/** The `appTools` branch of `resolveToolkitSetup` (toolkit already on). */
function resolveAppTools(
  appTools: { dir: string, scope: string },
  pages: boolean | undefined,
  genericTools: boolean,
  mcpOAuth: boolean,
  mcpScopes: string[]
): ToolkitSetupPlan {
  if (pages === true) throw new Error(APP_TOOLS_WITH_PAGES_ERROR)
  const off = { enabled: true, genericTools, pages: false, pagesAtRoot: false } as const
  if (!mcpOAuth) return { ...off, appTools: null, appToolsAtRoot: false, warnings: [APP_TOOLS_NEED_SIGN_IN_WARNING] }
  if (!mcpScopes.includes(appTools.scope)) {
    throw new Error(`croutonMcpToolkit.appTools.scope "${appTools.scope}" is not in croutonAuth.mcpScopes (${mcpScopes.join(', ')}) — add it there`)
  }
  return { ...off, appTools, appToolsAtRoot: true, warnings: [] }
}

/** A root's package.json `name`, or null without a readable one (e.g. the app's own root). */
function packageNameOf(root: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown }
    return typeof pkg.name === 'string' && pkg.name ? pkg.name : null
  } catch {
    return null
  }
}

/** The `name` of each layer root's package.json; roots without a readable one are skipped. */
export function layerPackageNames(roots: string[]): string[] {
  return roots.map(packageNameOf).filter((name): name is string => name !== null)
}

// ─── page catalog (#4606) ───────────────────────────────────────────────────

/** The Nitro virtual module `deps.ts` reads the core blocks + page-type strings from. */
export const PAGE_CATALOG_VIRTUAL = '#crouton-mcp-toolkit/page-catalog'

/** crouton-pages' core block registry, relative to its layer root (pure data, type-only imports). */
const PAGES_BLOCK_REGISTRY = 'app/utils/block-registry'

/** The first layer root whose package is `name`, else null. */
export function layerRootOf(roots: string[], name: string): string | null {
  return roots.find(root => packageNameOf(root) === name) ?? null
}

const joinKey = (prefix: string, key: string): string => prefix ? `${prefix}.${key}` : key

/** Nested strings → `a.b.c` keys. Non-string leaves (numbers, null) are dropped. */
function flatten(obj: unknown, prefix: string, out: Record<string, string>): void {
  if (typeof obj === 'string') {
    out[prefix] = obj
    return
  }
  // Object(x): null/undefined → {}, numbers/booleans → a wrapper with no entries
  for (const [k, v] of Object.entries(Object(obj) as object)) flatten(v, joinKey(prefix, k), out)
}

/** One locale file's `*.pageTypes.*` strings as `[key, text]` pairs. */
function pageTypeEntries(file: unknown): Array<[string, string]> {
  const flat: Record<string, string> = {}
  flatten(file, '', flat)
  return Object.entries(flat).filter(([key]) => key.includes('.pageTypes.'))
}

/**
 * The page-type strings (`*.pageTypes.*` keys) from the layers' locale files,
 * flattened to `key → text`. Layers come highest-priority first (the app, then
 * its layers), so an earlier file wins a key, as in the app's i18n.
 */
export function pageTypeMessages(localeFiles: unknown[]): Record<string, string> {
  // Lowest priority first, so a later (higher-priority) entry overwrites it
  return Object.fromEntries([...localeFiles].reverse().flatMap(pageTypeEntries))
}

/** Each layer's `i18n/locales/<locale>.json`, parsed; missing / unreadable files are skipped. */
export function readLayerLocaleFiles(roots: string[], locale = 'en'): unknown[] {
  const files: unknown[] = []
  for (const root of roots) {
    try {
      files.push(JSON.parse(readFileSync(join(root, 'i18n/locales', `${locale}.json`), 'utf8')))
    } catch {
      // This layer ships no strings in that locale
    }
  }
  return files
}

/**
 * The virtual module's source: crouton-pages' `blockRegistry` as `coreBlocks`
 * (from its layer root, so the registry stays crouton-pages' own list), and the
 * page-type strings. No crouton-pages layer → no core blocks.
 */
export function pageCatalogVirtualSource(pagesLayerRoot: string | null, messages: Record<string, string>): string {
  const blocks = pagesLayerRoot
    ? `export { blockRegistry as coreBlocks } from ${JSON.stringify(join(pagesLayerRoot, PAGES_BLOCK_REGISTRY))}`
    : 'export const coreBlocks = {}'
  return `${blocks}\nexport const pageTypeMessages = ${JSON.stringify(messages)}\n`
}
