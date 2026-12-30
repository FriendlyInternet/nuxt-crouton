import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { LocaleObject } from '@nuxtjs/i18n'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Locales are driven by the app's crouton.config.js (same source the
// crouton-i18n layer uses). Keeping both layers on getLayerLocales()
// stops crouton-core from silently re-adding locales an app turned off;
// a locale with no texts file here is declared without one (falls back).

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-core')) {
  _dependencies.add('crouton-core')
  console.log('🍞 crouton:core ✓ Layer loaded')
}

export default defineNuxtConfig({
  // Auto-include i18n, auth, and admin layers
  // Order matters: i18n provides translation system that auth/admin consume
  extends: [
    '@fyit/crouton-i18n',
    '@fyit/crouton-auth',
    '@fyit/crouton-admin'
  ],

  modules: [
    // Must be before @nuxthub/core — sets hub.blob = true as a default so apps
    // that only declare hub: { db: 'sqlite' } still get blob storage enabled.
    join(currentDir, 'modules/ensure-hub-blob'),
    '@nuxthub/core',
    // Copies the schema chunks NuxtHub leaves behind (#5597)
    join(currentDir, 'modules/hub-schema-chunks'),
    '@nuxt/ui', '@vueuse/nuxt', '@nuxt/image', join(currentDir, 'modules/ipx-blob'), join(currentDir, 'modules/collection-forms'),
    // Root app's own ui.colors, the team-theme fallback (#6063)
    join(currentDir, 'modules/app-ui-colors'),
    '@nuxtjs/seo',
    // Visitors don't prefetch the editor/live-sync chunks (#4429)
    join(currentDir, 'modules/editor-no-prefetch')
  ],

  // Runtime config for server-side secrets
  runtimeConfig: {
    encryptionKey: '', // NUXT_ENCRYPTION_KEY - base64-encoded 32-byte key for AES-256-GCM
    crouton: {
      serverTiming: true // Set to false to disable Server-Timing headers
    }
  },

  // NuxtHub configuration for database, KV, blob storage
  // Apps can override with different providers (postgresql, mysql) or resource IDs
  hub: {
    db: 'sqlite', // Uses D1 on Cloudflare, local SQLite in dev
    blob: true // Required for ensureBlob auto-import and hubBlob() in upload endpoint
  },


  // Vite configuration to prevent duplicate module instances
  // This is critical for Yjs and ProseMirror which check constructor identity
  // See: https://github.com/yjs/yjs/issues/438
  // See: https://ui.nuxt.com/docs/components/editor (keyed plugin error fix)
  vite: {
    // Pre-bundle ProseMirror to avoid "Adding different instances of a keyed plugin" error
    // This is the official Nuxt UI fix for Editor component issues
    optimizeDeps: {
      include: [
        // ProseMirror - fixes "keyed plugin" error
        '@nuxt/ui > prosemirror-state',
        '@nuxt/ui > prosemirror-transform',
        '@nuxt/ui > prosemirror-model',
        '@nuxt/ui > prosemirror-view',
        '@nuxt/ui > prosemirror-gapcursor',
        // Yjs - fixes "already imported" warning
        '@nuxt/ui > yjs',
        '@nuxt/ui > y-prosemirror'
      ]
    },
    resolve: {
      dedupe: [
        // Yjs and related protocols
        'yjs',
        'y-prosemirror',
        'y-protocols',
        // ProseMirror modules (used by TipTap)
        'prosemirror-state',
        'prosemirror-view',
        'prosemirror-model',
        'prosemirror-transform',
        // TipTap core (shares ProseMirror instances)
        '@tiptap/pm',
        '@tiptap/core',
        // Vue (prevent multiple instances in SSR)
        'vue'
      ]
    }
  },

  css: [
    join(currentDir, 'app/assets/css/typography.css'),
    // phone page scrolling for the admin layouts (#4594)
    join(currentDir, 'app/assets/css/admin-doc-scroll.css')
  ],

  // App chrome (admin, auth, account, onboarding) is never public content:
  // keep it out of every app's sitemap and robots.txt (#2244). Staging is made
  // non-indexable separately — deploy-app.yml sets NUXT_SITE_INDEXABLE=false.
  sitemap: {
    exclude: ['/admin/**', '/super-admin/**', '/auth/**', '/account', '/account/**', '/onboarding/**', '/dashboard/**']
  },
  robots: {
    disallow: ['/admin', '/super-admin', '/auth', '/account', '/onboarding', '/dashboard']
  },

  $meta: {
    description: 'Base CRUD layer for FYIT collections',
    name: 'crouton-core'
  },

  i18n: {
    locales: getLayerLocales(join(currentDir, 'i18n/locales')) as LocaleObject[],
    langDir: '../i18n/locales'
  },

  components: {
    dirs: [
      {
        path: join(currentDir, 'app/components'),
        prefix: 'Crouton',
        global: true
      },
      {
        // Stubs - low priority so other packages can override
        // e.g., nuxt-crouton-editor overrides CroutonEditorSimple
        path: join(currentDir, 'app/components/stubs'),
        global: true,
        priority: -1
      }
    ]
  },

  imports: {
    dirs: [join(currentDir, 'app/composables')]
  },

  // Alias for collection type registry - allows module augmentation
  alias: {
    '#crouton/types': join(currentDir, 'app/types/collections.ts')
  },

  // Auto-import server utils
  nitro: {
    imports: {
      dirs: [join(currentDir, 'server/utils')]
    }
  }
})
