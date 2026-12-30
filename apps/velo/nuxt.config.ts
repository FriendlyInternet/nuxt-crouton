import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cfStubs = resolve(__dirname, 'server/utils/_cf-stubs')
const bookingsDir = dirname(createRequire(import.meta.url).resolve('@fyit/crouton-bookings'))

// The daily reminder timer runs ONLY on the deployed Cloudflare build (owner, #3930):
// `$production` never applies to `nuxt dev`, and the preset check keeps a local
// `nuxt build`/`nuxt preview` without NITRO_PRESET timer-free.
// Must match the top-level triggers.crons in wrangler.jsonc.
const cloudflareBuild = (process.env.NITRO_PRESET ?? '').startsWith('cloudflare')

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  // crouton-devtools is what INSTALLS the review overlay (it gates + installs
  // @fyit/crouton-feedback). Without it, `NUXT_PUBLIC_CROUTON_REVIEW=true` sets a
  // flag no module reads and a "review preview" serves nothing to pin a comment on
  // (#2073). In a production build the module gates itself off entirely — it
  // returns before installing anything unless dev / the devtools flag / the review
  // flag is set — so this costs a normal deploy nothing.
  modules: ['@fyit/crouton-devtools'],
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  // Nuxt 5 mode, still on Nuxt 4 (epic #5436)
  future: { compatibilityVersion: 5 },
  // Keep server auto-imports on; Nuxt 5 mode flips the default off (#5437)
  experimental: { nitroAutoImports: true },
  devtools: { enabled: true },
  devServer: { port: 3006 },
  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-layout',
    '@fyit/crouton-i18n',
    '@fyit/crouton-assets',
    '@fyit/crouton-pages',
    '@fyit/crouton-bookings',
    '@fyit/crouton-charts',
    '@fyit/crouton-email',
    '@fyit/crouton-maps',
    '@fyit/crouton-events',
    '@fyit/crouton-collab',
    '@fyit/crouton-mcp-toolkit',
  ],

  // Claude edits a page live (#3982): only the page tools, never the generic
  // collection CRUD + token tools. Page tools are served at <origin>/mcp
  // (croutonAuth.mcpOAuth is on below); Claude signs in there, no key.
  croutonMcpToolkit: {
    enabled: true,
    genericTools: false,
    pages: true
  },
  hub: {
    blob: true,
    db: 'sqlite'
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },
  // og:site_name + schema-org site name — Site Config v4 no longer infers it
  site: { name: 'Velotheek' },

  // Enable booking email notifications
  runtimeConfig: {
    email: {
      from: 'noreply@messages.friendlyinter.net',
      fromName: 'Friendly Internet'
    },
    croutonBookings: {
      email: { enabled: true }
    },
    public: {
      crouton: {
        email: {
          brand: {
            name: 'Velotheek',
            primaryColor: '#0F766E',
            // Production default. Staging overrides it at runtime with the Worker var
            // NUXT_PUBLIC_CROUTON_EMAIL_BRAND_URL (wrangler.jsonc → env.staging.vars), so
            // a booking email sent from velo.pmcp.dev links back to staging (#2405).
            url: 'https://velo.friendlyinter.net'
          }
        }
      } as any,
      croutonBookings: {
        email: { enabled: true }
      }
    }
  },

  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    appName: 'Velo',
    // Invite-only: only people with a pending invitation can create an account (#3340)
    signup: 'invite',
    // Only the site admin creates books (teams); everyone else joins by invite
    teams: { allowCreate: 'superAdmin' },
    methods: {
      passkeys: false
    },
    // Claude / ChatGPT sign in to <origin>/mcp (#4096/#4098)
    mcpOAuth: true
  },

  // Velo's own strings (the Assistants IA page, #4098) — merged with the layers';
  // `language` is required (#4857): this list wins over the layers' and `<html lang>` reads it
  i18n: {
    locales: [
      { code: 'fr', name: 'Français', file: 'fr.json', language: 'fr' },
      { code: 'nl', name: 'Nederlands', file: 'nl.json', language: 'nl' },
      { code: 'en', name: 'English', file: 'en.json', language: 'en' }
    ],
    langDir: '../i18n/locales'
  },

  routeRules: {
    // Static assets — immutable cache (hashed filenames)
    '/_nuxt/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } },

    // NOTE: Do NOT add swr/isr/cache rules with a '*' segment on any
    // parameterised API prefix (/api/teams/*, /api/crouton-bookings/teams/*, …).
    // Nuxt registers its page renderer on the rule's path, so radix3 then sees
    // two ':param' children and sends deeper routes to "Page Not Found" (#4300).
    // To cache an endpoint, do it in its handler (defineCachedEventHandler).
    // Guarded by scripts/lib/route-rules-shadow.test.mjs.

    // Auth pages — prerender (static, no data) + no caching fallback
    '/auth/login': { prerender: true },
    '/auth/register': { prerender: true },
    '/auth/forgot-password': { prerender: true },
    '/auth/**': { headers: { 'cache-control': 'no-store' } },

    // Admin — no caching (personalized)
    '/admin/**': { headers: { 'cache-control': 'no-store' } },
  },

  // Cloudflare Workers deployment — preset supplied at build via NITRO_PRESET
  // (cf:deploy/cf:staging); intentionally NOT pinned here so dev/build stay preset-free.
  nitro: {
    alias: {
      '@better-auth/passkey/client': resolve(cfStubs, 'client'),
      '@better-auth/passkey': cfStubs,
      'tsyringe': cfStubs,
      'reflect-metadata': cfStubs,
      '@peculiar/x509': cfStubs,
      '@simplewebauthn/server': cfStubs
    }
  },

  $production: cloudflareBuild
    ? {
        nitro: {
          experimental: { tasks: true },
          tasks: {
            'bookings:scheduled-emails': { handler: join(bookingsDir, 'server/tasks/bookings/scheduled-emails.ts') }
          },
          scheduledTasks: { '0 7 * * *': ['bookings:scheduled-emails'] }
        }
      }
    : {}
})