import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-charts')) {
  _dependencies.add('crouton-charts')
  console.log('🍞 crouton:charts ✓ Layer loaded')
}

export default defineNuxtConfig({
  $meta: {
    description: 'Chart visualizations layer for Nuxt Crouton - collection-driven charts powered by nuxt-charts',
    name: 'crouton-charts'
  },

  // Extends crouton-core for collections and team context
  extends: ['@fyit/crouton-core'],

  // Register nuxt-charts module
  modules: ['nuxt-charts'],

  // Component configuration
  components: {
    dirs: [
      {
        path: join(currentDir, 'app/components'),
        prefix: 'CroutonCharts',
        global: true
      }
    ]
  },

  // Composables auto-import
  imports: {
    dirs: [join(currentDir, 'app/composables')]
  },

  // i18n for the chart filter bar (#3949) - translations auto-merge when this layer is extended
  i18n: {
    // The app's locales from crouton.config.js, so this layer never adds a
    // language the app didn't configure (a language with no file here falls back).
    locales: getLayerLocales(join(currentDir, 'i18n/locales')),
    langDir: '../i18n/locales'
  }
})
