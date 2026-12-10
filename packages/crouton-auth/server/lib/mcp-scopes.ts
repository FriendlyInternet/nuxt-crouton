/**
 * Default tool scopes an MCP client (Claude, ChatGPT, …) may ask for (#4096).
 *
 * One scope per tool set. The default is `pages` (crouton-pages' live page
 * tools). An app that brings its own tools sets `croutonAuth.mcpScopes`
 * (#4698); `buildPlugins` reads it through `resolveMcpScopes`, falling back to
 * this list. `offline_access` is added by `auth.ts` on top (it is a
 * sign-in-server scope, not a tool scope).
 */
import { DEFAULT_MCP_SCOPES } from '../../shared/utils/mcp-scopes'

export const mcpScopes: string[] = DEFAULT_MCP_SCOPES
