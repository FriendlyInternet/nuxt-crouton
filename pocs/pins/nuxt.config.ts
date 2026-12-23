import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  // The review overlay the PR preview flow requires (#2073).
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  // Nuxt 5 mode trial — see https://github.com/FriendlyInternet/nuxt-crouton/issues/5437
  future: { compatibilityVersion: 5 },
  // Keep server auto-imports on; Nuxt 5 mode flips the default off (#5437)
  experimental: { nitroAutoImports: true },
  // Nitro v3 trial (#5571): shared server code still uses nitropack/runtime and
  // toWebRequest; without this bridge every auth call returns 500. Remove after epic #5436 steps 6–7.
  nitroLegacy: true,
  // Default fs driver makes a random id at load time, which Cloudflare forbids (#5571).
  // Trade-off: old client chunks are not kept across deploys.
  skewProtection: { storage: { driver: 'memory' } },
  devtools: { enabled: true },

  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-layout',
    '@fyit/crouton-i18n',
    // Generated collection layers must come last
    './layers/main'
  ],

  hub: {
    db: 'sqlite',
    kv: true
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },

  // Passkeys are incompatible with Cloudflare Workers (tsyringe) — disable them.
  croutonAuth: {
    methods: {
      passkeys: false
    }
  },

  // Cloudflare Workers deployment — disabling passkeys alone doesn't keep tsyringe
  // out of the server bundle; alias the CF-incompatible packages to no-op stubs like
  // every deployable crouton app (velo/booking-demo pattern). Without this the first
  // deploy fails Worker validation: "tsyringe requires a reflect polyfill" (10021).
  nitro: {
    alias: {
      '@better-auth/passkey/client': resolve(cfStubs, 'client'),
      '@better-auth/passkey': cfStubs,
      'tsyringe': cfStubs,
      'reflect-metadata': cfStubs,
      '@peculiar/x509': cfStubs,
      '@simplewebauthn/server': cfStubs
    },
    // crouton-auth auto-imports drizzle's `desc`, which collides with a variable in
    // rolldown's runtime helper → `__exportAll is not a function` at start (#5571).
    // Remove after epic #5436 step 8.
    imports: { exclude: [/rolldown[\\/]runtime/] }
  }
})
