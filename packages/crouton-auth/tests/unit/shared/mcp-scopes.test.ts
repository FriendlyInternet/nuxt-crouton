// @vitest-environment node
/**
 * T2 (#4698) — the consent page shows offline_access and the configured tool
 * scopes only, in the order asked; unset config falls back to `pages`.
 */
import { describe, it, expect } from 'vitest'
import { DEFAULT_MCP_SCOPES, mcpConsentScopes, resolveMcpScopes } from '../../../shared/utils/mcp-scopes'

describe('mcp scopes (#4698)', () => {
  it('keeps offline_access + configured scopes, in the order asked', () => {
    expect(mcpConsentScopes(['logs', 'offline_access', 'pages'], ['logs'])).toEqual(['logs', 'offline_access'])
  })

  it('no configured scopes → pages is allowed', () => {
    expect(mcpConsentScopes(['logs', 'offline_access', 'pages'], undefined)).toEqual(['offline_access', 'pages'])
  })

  it('resolveMcpScopes: empty or missing → default, else the configured list', () => {
    expect(resolveMcpScopes()).toEqual(DEFAULT_MCP_SCOPES)
    expect(resolveMcpScopes([])).toEqual(['pages'])
    expect(resolveMcpScopes(['logs'])).toEqual(['logs'])
  })
})
