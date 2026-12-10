/**
 * `defineSignedInMcpHandler` (#4698) — an app's OWN tools at `/mcp`, behind
 * Claude's sign-in (crouton-auth's MCP OAuth, #4096).
 *
 * Auto-imported into the app (module.ts adds this folder to Nitro imports).
 * Used in the app's `server/<croutonMcpToolkit.appTools.dir>/index.ts`:
 *
 *   export default defineSignedInMcpHandler('logs', { tools: [listLogs] })
 *
 * Every request needs a Bearer token carrying `scope` (which must also be in
 * `croutonAuth.mcpScopes`); without one it answers 401/403 with a
 * `WWW-Authenticate` challenge so Claude signs in again. On success the caller
 * is on `event.context.croutonMcpSignIn` (`{ userId, tokenId }`); the token
 * names a user, never a team — check the team in the tool.
 *
 * `resources` and `prompts` are always empty: a missing field makes the toolkit
 * fall back to the shared pool (the generic collection resources and prompts).
 */
import { createError, getHeader, getRequestURL, setResponseHeader, type H3Event } from 'h3'
import { resolveSignInAccess, signInDeps, type SignInAccess, type SignInError } from '../mcp-pages/lib/auth'

type McpHandlerDefinition = Parameters<typeof defineMcpHandler>[0]

/** The request as the sign-in check reads it (URL + `Authorization`). */
function signInRequest(event: H3Event): Request {
  const authorization = getHeader(event, 'authorization')
  return new Request(getRequestURL(event), { headers: authorization ? { authorization } : {} })
}

/** Throw the sign-in failure with its `WWW-Authenticate` challenge so Claude signs in again. */
function throwSignInFailure(event: H3Event, error: SignInError): never {
  const challenge = (error.headers as Record<string, string> | undefined)?.['WWW-Authenticate']
  // Set on the response (h3 v1 keeps it on a thrown error) AND on the error (h3 v2 reads it there)
  if (challenge) setResponseHeader(event, 'WWW-Authenticate', challenge)
  throw createError({
    status: error.statusCode,
    statusText: error.message,
    ...(challenge ? { headers: { 'WWW-Authenticate': challenge } } : {})
  } as Parameters<typeof createError>[0])
}

export function defineSignedInMcpHandler(
  scope: string,
  def: Omit<McpHandlerDefinition, 'resources' | 'prompts' | 'middleware'>
) {
  return defineMcpHandler({
    ...def,
    resources: [],
    prompts: [],
    middleware: async (event: H3Event) => {
      const { data, error } = await resolveSignInAccess(signInRequest(event), await signInDeps(event), scope)
      if (error) throwSignInFailure(event, error)
      const signedIn: SignInAccess = data
      event.context.croutonMcpSignIn = signedIn
    }
  } as McpHandlerDefinition)
}
