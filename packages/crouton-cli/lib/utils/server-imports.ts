// Generated server code imports its Nuxt server helpers from `nuxt/server` instead of
// relying on auto-imports (#5578) — Nuxt 5 stops filling them in. The import line is
// derived from the code itself, so a template can never call a helper it doesn't import.
// A new helper used in a generator template goes into this list.
export const SERVER_HELPERS = [
  'createError',
  'defineEventHandler',
  'getQuery',
  'getRouterParams',
  'readBody',
  'readValidatedBody',
  'useServerHooks'
] as const

/**
 * The `import { … } from 'nuxt/server'` line for every helper `code` calls (with or
 * without a type argument: `readBody(` and `readBody<…>(`), in list order — or `''`
 * when it calls none. A bare mention (a comment without `(`/`<`) does not count.
 */
export function serverImports(code: string): string {
  const used = SERVER_HELPERS.filter(name => new RegExp(`\\b${name}\\s*[(<]`).test(code))
  return used.length ? `import { ${used.join(', ')} } from 'nuxt/server'` : ''
}

/**
 * Put the `nuxt/server` import on its own line right after the first `headerLines`
 * lines (the generated endpoints' two header comments). No helpers → unchanged.
 */
export function withServerImports(code: string, headerLines = 2): string {
  const line = serverImports(code)
  if (!line) return code
  const lines = code.split('\n')
  lines.splice(headerLines, 0, line)
  return lines.join('\n')
}
