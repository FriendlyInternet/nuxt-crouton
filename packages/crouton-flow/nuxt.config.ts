import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-flow')) {
  _dependencies.add('crouton-flow')
  console.log('🍞 crouton:flow ✓ Layer loaded')
}

export default defineNuxtConfig({
  $meta: {
    description: 'Vue Flow integration layer for Nuxt Crouton - graph/DAG visualization',
    name: 'crouton-flow'
  },

  // Extend crouton-collab for shared collaboration infrastructure
  extends: ['@fyit/crouton-collab'],

  // Note: This is an addon layer - users must explicitly extend:
  // extends: ['@fyit/crouton-core', '@fyit/crouton-flow']

  // Component configuration
  components: {
    dirs: [
      {
        path: join(currentDir, 'app/components'),
        prefix: 'CroutonFlow',
        global: true
      }
    ]
  },

  // Pages
  pages: true,

  // Composables auto-import
  imports: {
    dirs: [join(currentDir, 'app/composables')]
  },

  // Server utilities auto-import
  nitro: {
    experimental: {
      websocket: true
    },
    imports: {
      dirs: [join(currentDir, 'server/utils')]
    }
  },

  // i18n translations
  i18n: {
    // The app's locales from crouton.config.js, so this layer never adds a
    // language the app didn't configure (a language with no file here falls back).
    locales: getLayerLocales(join(currentDir, 'i18n/locales')),
    langDir: '../i18n/locales'
  },

  // Transpile Vue Flow for SSR compatibility
  build: {
    transpile: ['@vue-flow/core', '@vue-flow/background', '@vue-flow/controls', '@vue-flow/minimap']
  },

  // Vite optimization for Vue Flow
  vite: {
    optimizeDeps: {
      include: ['@vue-flow/core', '@vue-flow/background', '@vue-flow/controls', '@vue-flow/minimap', '@dagrejs/dagre']
    }
  }
})
