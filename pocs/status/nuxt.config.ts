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
  // crouton-flow draws the Map tab (#5749, CroutonFlow in ephemeral mode). It pulls in crouton-collab;
  // live sync stays off because this app doesn't opt in. It also brings its admin Flows page + API,
  // whose `flow_configs` table is in this app's migrations for that reason.
  extends: ['@fyit/crouton-core', '@fyit/crouton-i18n', '@fyit/crouton-email', '@fyit/crouton-mcp-toolkit', '@fyit/crouton-flow', './layers/inbox', './layers/pipeline'],

  // Connector for Claude (#4715): only the status app's own tools, at <origin>/mcp,
  // behind Claude's sign-in (croutonAuth.mcpOAuth below), scope `status` (#5652). Tools: server/mcp-status/.
  croutonMcpToolkit: {
    enabled: true,
    genericTools: false,
    appTools: { dir: 'mcp-status', scope: 'status' }
  },
  hub: {
    db: 'sqlite',
    kv: true
  },

  // The map is the first screen at `/` since #6028; its old address still leads there (exact path, no `*`).
  routeRules: {
    '/map': { redirect: '/' }
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },

  // Owner-only sign-in by emailed link: no passwords, no passkeys. Who may request
  // a link (and that nobody can sign up) is enforced in server/middleware/owner-only.ts.
  croutonAuth: {
    // Signed-out visitors land on the status-only /signin (not /auth/*: the shared auth modal grabs those)
    ui: { redirects: { unauthenticated: '/signin' } },
    // One-team mode on the team every deploy seeds (seed:org:test1); the owner joins it on sign-in (#3786)
    teams: { defaultTeamSlug: 'test1', allowCreate: false, showSwitcher: false },
    methods: {
      password: false,
      passkeys: false,
      // Link stays valid 60 minutes (default is 5)
      magicLink: { expiresIn: 3600 }
    },
    // Claude signs in to <origin>/mcp (#4715); `status` is the only scope it can ask for (#5652:
    // logs + draft tickets; a connection registered under the old `logs` scope gets invalid_scope)
    mcpOAuth: true,
    mcpScopes: ['status']
  },

  // The status app's own strings: only the consent line for the `status` scope, merged with the layers'
  i18n: {
    locales: [
      { code: 'en', name: 'English', file: 'en.json' },
      { code: 'fr', name: 'Français', file: 'fr.json' },
      { code: 'nl', name: 'Nederlands', file: 'nl.json' }
    ],
    langDir: '../i18n/locales'
  },

  runtimeConfig: {
    email: {
      fromName: 'Crouton Status'
    },
    public: {
      crouton: {
        email: {
          brand: { name: 'Crouton Status' }
        }
      } as any
    },
    // The one email allowed to sign in. Set ONLY as the Worker var NUXT_STATUS_OWNER_EMAIL
    // (never committed; public repo). Empty = nobody can sign in.
    statusOwnerEmail: '',
    // The only repo whose webhook events mark the inbox for a sync (#4309, NUXT_GITHUB_REPO).
    githubRepo: 'FriendlyInternet/nuxt-crouton',
    // What a new-site ticket's `crouton init` command is built from (#6100): the owner's mail domain
    // (<name>@<domain>), the sender address, and the staging domain (<name>.<domain>). Set as Worker vars
    // in wrangler.jsonc env.staging (NUXT_NEW_SITE_*); not secret. A site ask is refused while one is empty.
    newSiteOwnerDomain: '',
    newSiteEmailFrom: '',
    newSiteStagingDomain: '',
    // Seed the review-login passwords derive from. Pushed to the Worker by the staging deploy
    // (deploy-app.yml, status app only) as NUXT_REVIEW_SEED_SECRET; never committed.
    reviewSeedSecret: '',
    // `pr<N>` on a PR preview Worker only (NUXT_REVIEW_PREVIEW_KEY, pushed by the deploy): turns on
    // /api/review/preview-session so CI can screenshot the link-only login. Empty everywhere else.
    reviewPreviewKey: '',
    // Cloudflare account id for the browser-logs read (NUXT_CLOUDFLARE_ACCOUNT_ID, #4682); pushed by deploy-app.yml to shared staging only.
    cloudflareAccountId: '',
    // Cloudflare API token (Workers Observability Read) for the browser-logs read (NUXT_CLOUDFLARE_LOGS_TOKEN, #4682); shared staging only.
    cloudflareLogsToken: ''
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