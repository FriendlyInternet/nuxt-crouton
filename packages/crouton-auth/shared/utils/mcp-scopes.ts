/**
 * Tool scopes for Claude's sign-in (#4096, #4698). Pure, no imports: read by
 * the server (`buildPlugins`) and by the consent page.
 *
 * `croutonAuth.mcpScopes` names the tool scopes Claude may ask for. Unset or
 * empty → `['pages']` (crouton-pages' page tools). The fallback is applied
 * here, where the value is read, NOT in the module defaults: defu concatenates
 * arrays, so a default of `['pages']` would always be added to the app's list.
 */
export const DEFAULT_MCP_SCOPES: string[] = ['pages']

/** The configured scopes when it is a non-empty array, else the default. */
export function resolveMcpScopes(configured?: string[]): string[] {
  return Array.isArray(configured) && configured.length > 0 ? configured : DEFAULT_MCP_SCOPES
}

/**
 * The scopes the consent page shows, in the order asked: `offline_access` and
 * the configured tool scopes. Anything else in the request is dropped.
 */
export function mcpConsentScopes(asked: string[], configured?: string[]): string[] {
  const allowed = resolveMcpScopes(configured)
  return asked.filter(scope => scope === 'offline_access' || allowed.includes(scope))
}
