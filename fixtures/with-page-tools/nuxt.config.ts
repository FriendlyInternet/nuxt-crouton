// https://nuxt.com/docs/api/configuration/nuxt-config
//
// Page-tools e2e fixture (#5945): crouton-pages + crouton-collab +
// crouton-mcp-toolkit with `pages: true`, signed in through crouton-auth's
// MCP OAuth. A throwaway site a test run starts itself; signed in to without a
// browser by scripts/eval-golden/site-sign-in.mjs (e2e/page-tools.smoke.spec.ts).
// The bookings, maps and charts layers give the layout tools real blocks (#5986).
export default defineNuxtConfig({
  css: ['~/assets/css/main.css'],
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },

  extends: [
    '@fyit/crouton-core',
    '@fyit/crouton-i18n',
    '@fyit/crouton-editor',
    '@fyit/crouton-pages',
    '@fyit/crouton-collab',
    '@fyit/crouton-mcp-toolkit',
    '@fyit/crouton-layout',
    '@fyit/crouton-maps',
    '@fyit/crouton-charts',
    '@fyit/crouton-bookings'
  ],

  hub: {
    db: 'sqlite',
    kv: true,
    blob: true
  },

  // Disable OG Image to reduce bundle size for Cloudflare (saves ~4MB)
  ogImage: { enabled: false },

  // Page tools only: they need crouton-pages + crouton-collab extended and
  // croutonAuth.mcpOAuth (without it they are silently not served).
  croutonMcpToolkit: {
    enabled: true,
    genericTools: false,
    pages: true
  },

  // Disable passkeys for Cloudflare Workers (tsyringe incompatibility)
  croutonAuth: {
    mcpOAuth: true,
    methods: {
      passkeys: false
    }
  },

  runtimeConfig: {
    croutonBookings: {
      email: {
        enabled: false
      },

      bookingModes: ['slots']
    },

    public: {
      croutonBookings: {
        email: {
          enabled: false
        },

        bookingModes: ['slots']
      },

      maps: {
        style: 'liberty'
      }
    },

    maps: {
      geocodingUrl: 'https://nominatim.openstreetmap.org'
    }
  }
})