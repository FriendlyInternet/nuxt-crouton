/**
 * `requireMcpOwner()` (#4715) — every status MCP tool calls it first. Reads the
 * signed-in user from `defineSignedInMcpHandler` (`event.context.croutonMcpSignIn`)
 * and the owner email from `statusOwnerEmail`; the rule lives in mcp-owner-core.ts.
 */
import { checkMcpOwner, type McpOwnerCheck } from './mcp-owner-core'

interface UserLookup {
  adapter: {
    findOne: <T>(query: { model: string, where: Array<{ field: string, value: string }> }) => Promise<T | null>
  }
}

export async function requireMcpOwner(): Promise<McpOwnerCheck> {
  const event = useEvent()
  const userId = (event.context.croutonMcpSignIn as { userId?: string } | undefined)?.userId
  const ownerEmail = String(useRuntimeConfig(event).statusOwnerEmail || '')
  return checkMcpOwner({
    userId,
    ownerEmail,
    findEmail: async (id) => {
      const ctx = await (useServerAuth(event) as unknown as { $context: Promise<UserLookup> }).$context
      const user = await ctx.adapter.findOne<{ email?: string | null }>({ model: 'user', where: [{ field: 'id', value: id }] })
      return user?.email ?? null
    }
  })
}
