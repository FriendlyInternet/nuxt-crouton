import { describe, it, expect } from 'vitest'
import { checkMcpOwner, OWNER_ONLY_RESULT } from '../server/utils/mcp-owner-core'

const OWNER = 'owner@example.com'
const emails: Record<string, string> = {
  owner: '  OWNER@Example.COM  ',
  review: 'delivered+status@resend.dev'
}
const findEmail = async (id: string) => emails[id] ?? null

// covers: T3 (ticket case 3)
describe('checkMcpOwner (#4715)', () => {
  it('lets the owner through, whatever the case and spacing of the stored email', async () => {
    expect(await checkMcpOwner({ userId: 'owner', ownerEmail: OWNER, findEmail })).toEqual({ data: { userId: 'owner' }, error: null })
  })

  it('refuses another user (the review login)', async () => {
    expect(await checkMcpOwner({ userId: 'review', ownerEmail: OWNER, findEmail })).toEqual({ data: null, error: OWNER_ONLY_RESULT })
  })

  it('refuses everyone when no owner email is set', async () => {
    expect(await checkMcpOwner({ userId: 'owner', ownerEmail: '', findEmail })).toEqual({ data: null, error: OWNER_ONLY_RESULT })
  })

  it('refuses a missing user, an unknown user, and a lookup that throws', async () => {
    expect((await checkMcpOwner({ userId: undefined, ownerEmail: OWNER, findEmail })).error).toBe(OWNER_ONLY_RESULT)
    expect((await checkMcpOwner({ userId: 'gone', ownerEmail: OWNER, findEmail })).error).toBe(OWNER_ONLY_RESULT)
    const boom = async () => { throw new Error('db down') }
    expect((await checkMcpOwner({ userId: 'owner', ownerEmail: OWNER, findEmail: boom })).error).toBe(OWNER_ONLY_RESULT)
  })

  it('the refusal is an MCP tool error', () => {
    expect(OWNER_ONLY_RESULT.isError).toBe(true)
    expect(OWNER_ONLY_RESULT.content[0]!.type).toBe('text')
  })
})
