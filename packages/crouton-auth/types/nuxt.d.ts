/**
 * Nuxt Type Augmentation for @crouton/auth
 *
 * Provides proper typing for useRuntimeConfig() when using @crouton/auth.
 * The public copy is `PublicCroutonAuthConfig` (OAuth provider names only);
 * the full OAuth settings live server-only in `runtimeConfig.auth.oauth` (#5457).
 */
import type { PublicCroutonAuthConfig, AuthServerRuntimeConfig } from './config'

declare module 'nuxt/schema' {
  interface PublicRuntimeConfig {
    crouton?: {
      auth?: PublicCroutonAuthConfig
    }
  }

  interface RuntimeConfig {
    auth?: AuthServerRuntimeConfig
  }
}

// Also augment @nuxt/schema for backwards compatibility
declare module '@nuxt/schema' {
  interface PublicRuntimeConfig {
    crouton?: {
      auth?: PublicCroutonAuthConfig
    }
  }

  interface RuntimeConfig {
    auth?: AuthServerRuntimeConfig
  }
}

export {}
