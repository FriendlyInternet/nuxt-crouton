import { describe, it, expect } from 'vitest'
import { connectReturnPath } from '../shared/connect-return'
import { isSafePath, REDIRECT_MAX } from '../shared/safe-path'

const ORIGINAL = {
  response_type: 'code',
  client_id: 'client_1',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'logs offline_access',
  state: 's1',
  code_challenge: 'abc',
  code_challenge_method: 'S256',
  resource: 'https://status.test/mcp'
}

// covers: T2 (ticket case 2)
describe('connectReturnPath (#4715)', () => {
  it('rebuilds the authorize address with the original keys only', () => {
    const path = connectReturnPath({ ...ORIGINAL, sig: 'S', exp: '123', ba_iat: '1', ba_pl: 'x', ba_param: ['a', 'b'] })
    expect(path).not.toBeNull()
    expect(path!.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
    const params = new URLSearchParams(path!.split('?')[1])
    expect(Object.fromEntries(params)).toEqual(ORIGINAL)
    expect([...params.keys()].sort()).toEqual(Object.keys(ORIGINAL).sort())
    expect(isSafePath(path, REDIRECT_MAX)).toBe(true)
  })

  it('returns null without a sig', () => {
    expect(connectReturnPath({ ...ORIGINAL })).toBeNull()
    expect(connectReturnPath({ ...ORIGINAL, sig: '' })).toBeNull()
  })

  it('drops prompt=login so the fresh request does not loop back to login', () => {
    const path = connectReturnPath({ ...ORIGINAL, prompt: 'login', sig: 'S' })!
    expect(new URLSearchParams(path.split('?')[1]).has('prompt')).toBe(false)
    const kept = connectReturnPath({ ...ORIGINAL, prompt: 'login consent', sig: 'S' })!
    expect(new URLSearchParams(kept.split('?')[1]).get('prompt')).toBe('consent')
  })

  it('returns null when the address is longer than the return-path limit', () => {
    expect(connectReturnPath({ ...ORIGINAL, state: 'x'.repeat(5000), sig: 'S' })).toBeNull()
  })
})
