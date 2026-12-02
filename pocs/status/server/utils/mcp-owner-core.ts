/**
 * Owner check for the status app's Claude tools (#4715). Pure: no Nitro imports,
 * so it is unit-tested without booting Nuxt (tests/mcp-owner.test.ts).
 *
 * The token Claude sends names a user, not the owner. `owner-only.ts` blocks other
 * people from signing in, but a second user can still exist (the review login), so
 * every tool calls this first. The rule is the app's one owner rule, `isOwnerSession`.
 */
import { isOwnerSession } from './github-core'

/** What a tool returns when the caller is not the owner (an MCP tool error result). */
export const OWNER_ONLY_RESULT = {
  content: [{ type: 'text' as const, text: 'Only the owner of this status app can use its tools.' }],
  isError: true
}

export type McpOwnerCheck =
  | { data: { userId: string }, error: null }
  | { data: null, error: typeof OWNER_ONLY_RESULT }

/** The owner when the signed-in user's email is the owner email; otherwise the tool error. */
export async function checkMcpOwner(opts: {
  userId: string | null | undefined
  ownerEmail: string | null | undefined
  findEmail: (userId: string) => Promise<string | null | undefined>
}): Promise<McpOwnerCheck> {
  const refused = { data: null, error: OWNER_ONLY_RESULT } as const
  if (!opts.userId) return refused
  try {
    const email = await opts.findEmail(opts.userId)
    if (!isOwnerSession({ user: { email } }, opts.ownerEmail ?? '')) return refused
    return { data: { userId: opts.userId }, error: null }
  }
  catch {
    return refused
  }
}
