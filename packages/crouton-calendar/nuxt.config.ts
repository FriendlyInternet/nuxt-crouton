import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-calendar')) {
  _dependencies.add('crouton-calendar')
  console.log('🍞 crouton:calendar ✓ Layer loaded')
}

export default defineNuxtConfig({
  // Note: This is an addon layer - users must explicitly extend:
  // extends: ['@fyit/crouton-core', '@fyit/crouton-calendar']

  $meta: {
    description: 'Swipeable week/month calendar views for Nuxt Crouton',
    name: 'crouton-calendar'
  },

  components: {
    dirs: [
      {
        path: join(currentDir, 'app/components'),
        prefix: 'CroutonCalendar',
        global: true
      }
    ]
  },

  // i18n configuration - translations auto-merge when this layer is extended
  i18n: {
    // The app's locales from crouton.config.js, so this layer never adds a
    // language the app didn't configure (a language with no file here falls back).
    locales: getLayerLocales(join(currentDir, 'i18n/locales')),
    langDir: '../i18n/locales'
  },

  imports: {
    dirs: [join(currentDir, 'app/composables')]
  }
})
