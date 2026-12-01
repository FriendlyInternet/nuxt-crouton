/**
 * `/mcp` gate (#3982, #4097) — registered by module.ts ONLY when
 * `croutonMcpToolkit.genericTools === false`. It lives in server/handlers/ (not
 * server/middleware/) so it is never auto-registered.
 *
 * Turning the toolkit on for the page tools must not also open the generic
 * collection CRUD + token tools: this answers 404 for everything under `/mcp/`
 * (`/mcp/`, `/mcp/deeplink`, `/mcp/badge.svg`, `/mcp/pages`, any `/mcp/<name>`).
 * `/mcp` itself passes only when it serves the page tools or the app's tools
 * (`pagesAtRoot` / `appToolsAtRoot`: either with crouton-auth's sign-in on,
 * #4698) — never on the sign-in flag alone.
 */
import { createError, defineEventHandler, getRequestURL } from 'h3'

export function isBlockedGenericMcpPath(pathname: string, servedAtRoot = false): boolean {
  if (pathname === '/mcp') return !servedAtRoot
  return pathname.startsWith('/mcp/')
}

/** `/mcp` serves a tool set: the page tools or the app's own (module.ts sets the flags). */
export function servesAtRoot(runtime: { pagesAtRoot?: boolean, appToolsAtRoot?: boolean } = {}): boolean {
  return runtime.pagesAtRoot === true || runtime.appToolsAtRoot === true
}

export default defineEventHandler((event) => {
  const runtime = useRuntimeConfig().croutonMcpToolkit as { pagesAtRoot?: boolean, appToolsAtRoot?: boolean } | undefined
  if (isBlockedGenericMcpPath(getRequestURL(event).pathname, servesAtRoot(runtime))) {
    throw createError({ status: 404, statusText: 'Not Found' })
  }
})
