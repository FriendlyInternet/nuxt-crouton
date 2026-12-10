import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-assets')) {
  _dependencies.add('crouton-assets')
  console.log('🍞 crouton:assets ✓ Layer loaded')
}

export default defineNuxtConfig({
  $meta: {
    description: 'Asset management addon layer for nuxt-crouton with centralized media library',
    name: 'crouton-assets'
  },

  // The assets collection this package owns end to end (#2278):
  // schema, queries, routes, list, composable.
  extends: [join(currentDir, 'collections/assets')],

  // Enable blob storage for asset uploads
  // NuxtHub will merge this with the app's hub config
  hub: {
    blob: true
  },

  // Upload defaults (can be overridden in app nuxt.config.ts)
  runtimeConfig: {
    public: {
      croutonUpload: {
        maxSize: '10MB'
        // allowedTypes omitted = server defaults (raster images, SVG, PDF, Office)
      }
    }
  },

  // Component configuration
  components: {
    dirs: [
      {
        path: join(currentDir, 'app/components'),
        prefix: 'CroutonAssets',
        global: true
      }
    ]
  },

  // Composables
  imports: {
    dirs: [join(currentDir, 'app/composables')]
  },

  // i18n translations
  i18n: {
    // The app's locales from crouton.config.js, so this layer never adds a
    // language the app didn't configure (a language with no file here falls back).
    locales: getLayerLocales(join(currentDir, 'i18n/locales')),
    langDir: '../i18n/locales'
  }
})
