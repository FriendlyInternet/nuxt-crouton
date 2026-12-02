// Nuxt Crouton Events Configuration
// https://nuxt.com/docs/api/nuxt-config
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { getLayerLocales } from '@fyit/crouton-i18n/config-utils'

const currentDir = fileURLToPath(new URL('.', import.meta.url))

// Development startup log (deduplicated across layer resolution)
const _dependencies = (globalThis as unknown as Record<string, Set<string>>).__croutonLayers ??= new Set()
if (process.env.NODE_ENV !== 'production' && !_dependencies.has('crouton-events')) {
  _dependencies.add('crouton-events')
  console.log('🍞 crouton:events ✓ Layer loaded')
}

export default defineNuxtConfig({

  // Runtime config for event tracking
  runtimeConfig: {
    public: {
      croutonEvents: {
        enabled: true,
        snapshotUserName: true,
        errorHandling: {
          mode: 'toast', // 'silent' | 'toast' | 'throw'
          logToConsole: true
        },
        retention: {
          enabled: true,
          days: 90,
          maxEvents: 100000
        }
      }
    }
  },
  compatibilityDate: '2024-10-16',

  // i18n translations
  i18n: {
    // The app's locales from crouton.config.js, so this layer never adds a
    // language the app didn't configure (a language with no file here falls back).
    locales: getLayerLocales(join(currentDir, 'i18n/locales')),
    langDir: '../i18n/locales'
  }
})
