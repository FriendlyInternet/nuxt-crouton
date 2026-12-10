export interface CroutonMcpToolkitConfig {
  /**
   * MCP server name displayed to clients
   * @default 'crouton'
   */
  name?: string

  /**
   * Enable/disable the MCP toolkit
   * @default true in development, false in production
   */
  enabled?: boolean

  /**
   * Serve the generic collection CRUD + token tools at `/mcp`.
   * `false` answers 404 on `/mcp/*` (`/mcp/deeplink`, `/mcp/badge.svg`, any
   * `/mcp/<name>`); `/mcp` itself serves the page tools (`pages`) or the app's
   * tools (`appTools`), only with `croutonAuth.mcpOAuth` on. `true` cannot be combined with
   * `croutonAuth.mcpOAuth` (build error).
   * @default true
   */
  genericTools?: boolean

  /**
   * Serve the live page tools at `/mcp` when `croutonAuth.mcpOAuth` is on
   * (#3982, #4097) — else a build warning and no page tools. Needs
   * `@fyit/crouton-pages` and `@fyit/crouton-collab` extended — the build fails
   * otherwise.
   * @default false
   */
  pages?: boolean

  /**
   * Serve the app's OWN tools at `/mcp`, behind Claude's sign-in (#4698).
   * `dir` is relative to the app's `server/`; its `index.ts`
   * (`export default defineSignedInMcpHandler(scope, { tools: [...] })`) is the
   * handler served at `/mcp`. Only `index.ts` plus subfolders (`tools/`, `lib/`)
   * may sit at the folder's top level: every other top-level file loads as a
   * named handler. Needs `croutonAuth.mcpOAuth` (else a build warning and no
   * tools), cannot be combined with `pages: true`, and `scope` must be in
   * `croutonAuth.mcpScopes` (both build errors).
   * @default undefined
   */
  appTools?: { dir: string, scope: string }
}
