/**
 * The browser config names OAuth providers only (#5457) — `useAuth()` must
 * still list them from that names-only public copy.
 */
import { describe, it, expect, vi } from 'vitest'
import { ref, computed, readonly } from 'vue'
import { toPublicAuthConfig } from '../../../server/lib/oauth-config'
import { useAuth } from '../../../app/composables/useAuth'

const publicConfig = toPublicAuthConfig({
  methods: {
    oauth: {
      github: { clientId: 'a', clientSecret: 's' },
      discord: { clientId: 'b', clientSecret: 't' }
    }
  }
})

const mockAuthClient = {
  signIn: { email: vi.fn(), social: vi.fn(), passkey: vi.fn(), magicLink: vi.fn() },
  signUp: { email: vi.fn() },
  signOut: vi.fn()
}

vi.stubGlobal('useNuxtApp', () => ({ $authClient: mockAuthClient }))
vi.stubGlobal('useAuthClient', () => mockAuthClient)
vi.stubGlobal('useAuthConfig', () => publicConfig)
vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('readonly', readonly)
vi.stubGlobal('useSession', () => ({
  user: ref(null),
  isAuthenticated: ref(false),
  isPending: computed(() => false),
  error: ref(null),
  refresh: vi.fn(),
  clear: vi.fn(),
  activeOrganization: computed(() => null)
}))

describe('useAuth with the names-only public OAuth config (#5457)', () => {
  it('T3: still lists github and discord', () => {
    expect(JSON.stringify(publicConfig)).not.toContain('clientSecret')
    const { oauthProviders, hasOAuth } = useAuth()
    expect(oauthProviders.value).toEqual(['github', 'discord'])
    expect(hasOAuth.value).toBe(true)
  })
})
