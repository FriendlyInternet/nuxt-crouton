import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

// import.meta.url, not __dirname: Nuxt 5 mode loads config as native ESM (#5437)
const layerName = basename(dirname(fileURLToPath(import.meta.url)))

export default defineNuxtConfig({
  components: {
    dirs: [
      {
        path: './components',
        prefix: layerName,
        global: true // Makes them available globally
      }
    ]
  },
  extends: [
    './collections/categories',
    './collections/ateliers',
    './collections/persons',
    './collections/locations',
    './collections/news',
    './collections/downloads'
  ],
  i18n: {
    locales: [
      { code: 'en', file: 'en.json' }
    ],
    langDir: './locales'
  }
})
