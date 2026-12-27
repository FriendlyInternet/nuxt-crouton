import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-i18n',
    '@fyit/crouton-layout',
    '@fyit/crouton-editor',
    '@fyit/crouton-pages',
    '@fyit/crouton-collab',
    '@fyit/crouton-mcp-toolkit'
  ],
  hub: {
    db: 'sqlite',
    kv: true,
    blob: true
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },

  // Claude's page tools at <origin>/mcp (croutonAuth.mcpOAuth is on below); Claude signs in there, no key.
  croutonMcpToolkit: {
    enabled: true,
    genericTools: false,
    pages: true
  },

  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    methods: {
      passkeys: false
    },
    // Invite-only: only CROUTON_OWNER_EMAIL can sign up without an invitation.
    signup: 'invite',
    // One site, one team. `test1` is the team every preview deploy seeds and
    // attaches the review login to (scripts/seed-review-login.mjs), so the
    // app's single team must be that same team. The slug never shows publicly.
    teams: {
      defaultTeamSlug: 'test1',
      allowCreate: false,
      showSwitcher: false,
      showManagement: false
    },
    // Claude / ChatGPT sign in to <origin>/mcp
    mcpOAuth: true
  },
  // One-language public site: plain addresses (/about, not /en/about).
  runtimeConfig: {
    public: {
      croutonPages: {
        hideLocaleInUrl: true,
        // Domains this app itself runs on (not treated as a team's connected domain), e.g. ['myapp.com']
        appDomains: []
      }
    }
  },

  // Cloudflare Workers deployment — stub passkey/webauthn packages (tsyringe is
  // incompatible with workerd). Preset comes from NITRO_PRESET at build time.
  nitro: {
    alias: {
      '@better-auth/passkey/client': resolve(cfStubs, 'client'),
      '@better-auth/passkey': cfStubs,
      'tsyringe': cfStubs,
      'reflect-metadata': cfStubs,
      '@peculiar/x509': cfStubs,
      '@simplewebauthn/server': cfStubs,
      'papaparse': cfStubs
    }
  }
})
