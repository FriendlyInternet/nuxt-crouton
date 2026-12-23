/**
 * @fyit/crouton-mcp-toolkit Nuxt Module
 *
 * Integrates @nuxtjs/mcp-toolkit to expose Crouton collections
 * as MCP tools, resources, and prompts for AI assistants.
 */
import {
  defineNuxtModule,
  createResolver,
  installModule,
  addServerHandler,
  getLayerDirectories
} from '@nuxt/kit'
import { defu } from 'defu'
import type { Nuxt } from '@nuxt/schema'
import type { CroutonMcpToolkitConfig } from './types/index.ts'
import {
  PAGES_MCP_DIR,
  PAGE_CATALOG_VIRTUAL,
  layerPackageNames,
  layerRootOf,
  pageCatalogVirtualSource,
  pageTypeMessages,
  readLayerLocaleFiles,
  resolveToolkitSetup,
  toolkitAuthInputs,
  type ToolkitSetupPlan
} from './lib/pages-handler.ts'
import { resolveAiReady, type AiReadyConfig } from './lib/ai-ready.ts'

export const name = '@fyit/crouton-mcp-toolkit'
export const version = '0.1.0'

const defaults: CroutonMcpToolkitConfig = {
  name: 'crouton',
  enabled: undefined, // auto-detect
  genericTools: true,
  pages: false,
  appTools: undefined
}

interface McpDefinitionPaths {
  tools?: string[]
  resources?: string[]
  prompts?: string[]
  handlers?: string[]
}

export default defineNuxtModule<CroutonMcpToolkitConfig>({
  meta: {
    name,
    version,
    configKey: 'croutonMcpToolkit',
    compatibility: {
      nuxt: '^3.14.0 || ^4.0.0'
    }
  },

  defaults,

  async setup(moduleConfig, nuxt) {
    const resolver = createResolver(import.meta.url)
    const config = defu(moduleConfig, defaults)

    const plan = planSetup(config, nuxt)
    if (!plan.enabled) return

    // nuxt-ai-ready's own MCP tools/resources default off (#3982) — see resolveAiReady
    const options = nuxt.options as unknown as { aiReady?: AiReadyConfig }
    options.aiReady = resolveAiReady(options.aiReady)

    // Install @nuxtjs/mcp-toolkit
    // The toolkit auto-discovers tools/resources/prompts from ALL Nuxt layers
    // via getLayerDirectories(). Since our files are at server/mcp/{tools,resources,prompts}/,
    // the default dir: 'mcp' resolves correctly for this layer.
    await installModule('@nuxtjs/mcp-toolkit', {
      name: config.name
    })

    registerServedHandlers(nuxt, plan)

    // 404 for the toolkit's routes under /mcp; /mcp itself passes only when it serves the page tools or the app's tools
    if (!plan.genericTools) {
      addServerHandler({
        middleware: true,
        handler: resolver.resolve('./server/handlers/mcp-generic-gate')
      })
    }

    // Enable asyncContext so tools can use useEvent()
    nuxt.options.experimental = defu(nuxt.options.experimental, {
      asyncContext: true
    })

    // Add server utilities for auto-import
    nuxt.options.nitro = defu(nuxt.options.nitro, {
      imports: {
        dirs: [resolver.resolve('./server/utils')]
      }
    })

    // Transpile the module
    nuxt.options.build.transpile.push(resolver.resolve('./'))

    logEndpoints(nuxt.options.dev, plan)
  }
})

/**
 * Auto-detect: enabled in dev, disabled in prod (unless explicitly set).
 * Pages handler (#3982): opt-in, and refused without crouton-pages + crouton-collab —
 * decided before anything is installed so a misconfigured app fails the build.
 * Served at /mcp only with crouton-auth's sign-in on (`croutonAuth.mcpOAuth`, #4097).
 * App tools (#4698): the app's own handler folder, checked against `croutonAuth.mcpScopes`.
 * Prints the plan's warnings and, when enabled, sets `runtimeConfig.croutonMcpToolkit`
 * `{ pagesAtRoot, appToolsAtRoot }`.
 */
function planSetup(config: CroutonMcpToolkitConfig, nuxt: Nuxt): ToolkitSetupPlan {
  const { mcpOAuth, mcpScopes } = toolkitAuthInputs((nuxt.options as { croutonAuth?: { mcpOAuth?: unknown, mcpScopes?: unknown } }).croutonAuth)
  const plan = resolveToolkitSetup(config, nuxt.options.dev, () =>
    layerPackageNames(getLayerDirectories(nuxt).map(d => d.root)), mcpOAuth, mcpScopes
  )
  for (const warning of plan.warnings) console.warn(`🍞 crouton:mcp-toolkit ⚠ ${warning}`)
  if (!plan.enabled) return plan
  // Always set (even false): the /mcp gate reads it to decide whether /mcp itself passes
  nuxt.options.runtimeConfig.croutonMcpToolkit = defu(
    { pagesAtRoot: plan.pagesAtRoot, appToolsAtRoot: plan.appToolsAtRoot },
    nuxt.options.runtimeConfig.croutonMcpToolkit as Record<string, unknown> | undefined
  )
  return plan
}

/** The handler served at /mcp: the page tools (plus their catalog) or the app's own folder. */
function registerServedHandlers(nuxt: Nuxt, plan: ToolkitSetupPlan): void {
  if (plan.pagesAtRoot) {
    registerHandlerDir(nuxt, PAGES_MCP_DIR)
    registerPageCatalog(nuxt)
  }
  // Non-null only when served at /mcp (appToolsAtRoot)
  if (plan.appTools) registerHandlerDir(nuxt, plan.appTools.dir)
}

/**
 * The pages handler (and an app's `appTools.dir`) sits outside server/mcp/ so the
 * toolkit's scan never finds it on its own; add its folder (relative to a layer's
 * `server/` — see PAGES_MCP_DIR) before definitions load. Its unnamed `index.ts`
 * becomes the default handler, served at /mcp. The toolkit looks for that index in
 * every layer's `server/`, the app first, so a folder only the app has works too.
 */
function registerHandlerDir(nuxt: Nuxt, dir: string): void {
  const hook = nuxt.hook as unknown as (name: 'mcp:definitions:paths', fn: (paths: McpDefinitionPaths) => void) => void
  hook('mcp:definitions:paths', (paths) => {
    paths.handlers = [...(paths.handlers ?? []), dir]
  })
}

/**
 * `list_page_options` (#4606): crouton-pages' core block registry and the layers'
 * page-type strings, as a Nitro virtual module `deps.ts` imports. The registry is
 * read from the crouton-pages layer folder (it is not a published export), so the
 * list is always that package's own; package blocks come from `croutonBlocks`.
 */
function registerPageCatalog(nuxt: Nuxt): void {
  const roots = getLayerDirectories(nuxt).map(d => d.root)
  const source = pageCatalogVirtualSource(
    layerRootOf(roots, '@fyit/crouton-pages'),
    pageTypeMessages(readLayerLocaleFiles(roots, 'en'))
  )
  nuxt.options.nitro.virtual ||= {}
  nuxt.options.nitro.virtual[PAGE_CATALOG_VIRTUAL] = () => source
}

function logEndpoints(dev: boolean, plan: ToolkitSetupPlan): void {
  if (!dev) return
  const lines: Array<[boolean, string]> = [
    [plan.genericTools, '🍞 crouton:mcp-toolkit ✓ MCP endpoint available at /mcp'],
    [plan.pagesAtRoot, '🍞 crouton:mcp-toolkit ✓ Pages tools available at /mcp'],
    [plan.appToolsAtRoot, '🍞 crouton:mcp-toolkit ✓ App tools available at /mcp']
  ]
  for (const [on, line] of lines) {
    if (on) console.log(line)
  }
}

export type { CroutonMcpToolkitConfig } from './types/index.ts'
