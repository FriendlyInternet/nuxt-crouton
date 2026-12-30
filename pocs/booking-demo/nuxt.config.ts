import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')
// Packages workerd can't run, each pointed at the stub (the passkey client has its own file)
const stubbedPackages = ['@better-auth/passkey', 'tsyringe', 'reflect-metadata', '@peculiar/x509', '@simplewebauthn/server', 'papaparse']

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  // Nuxt 5 mode, still on Nuxt 4 (epic #5436)
  future: { compatibilityVersion: 5 },
  // Keep server auto-imports on; Nuxt 5 mode flips the default off (#5437)
  experimental: { nitroAutoImports: true },
  devtools: { enabled: true },
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-layout',
    '@fyit/crouton-i18n',
    '@fyit/crouton-bookings',
    '@fyit/crouton-maps',
    '@fyit/crouton-charts',
  ],
  hub: {
    db: 'sqlite',
    kv: true
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },

  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    methods: {
      passkeys: false
    }
  },

  // Cloudflare Workers deployment — stub passkey/webauthn packages (tsyringe is
  // incompatible with workerd). Preset comes from NITRO_PRESET at build time.
  nitro: {
    alias: {
      '@better-auth/passkey/client': resolve(cfStubs, 'client'),
      ...Object.fromEntries(stubbedPackages.map(name => [name, cfStubs]))
    }
  }
})