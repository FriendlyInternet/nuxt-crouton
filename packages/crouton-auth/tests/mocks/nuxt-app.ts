// unused: import { vi } from 'vitest'

// Mock nuxt app instance
export const mockNuxtApp = {
  $authClient: null as unknown
}

// Tests stub `useNuxtApp` globally (vi.stubGlobal). Source files that import it
// explicitly from 'nuxt/app' resolve here via the vitest alias, so forward to the
// test's stub when one exists; otherwise fall back to the static mock (#4728).
export function useNuxtApp(): any {
  const stubbed = (globalThis as { useNuxtApp?: () => unknown }).useNuxtApp
  if (typeof stubbed === 'function' && stubbed !== useNuxtApp) {
    return stubbed()
  }
  return mockNuxtApp
}

export function useRuntimeConfig() {
  return {
    public: {
      crouton: {
        auth: {
          mode: 'multi-tenant',
          methods: {
            password: true,
            oauth: {
              github: { clientId: 'test-github', clientSecret: 'test' },
              google: { clientId: 'test-google', clientSecret: 'test' }
            },
            passkeys: { enabled: true },
            twoFactor: { enabled: true },
            magicLink: { enabled: true }
          }
        }
      }
    }
  }
}

// Vue reactivity imports
export { ref, computed, readonly } from 'vue'
