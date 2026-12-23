import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const layerName = basename(dirname(fileURLToPath(import.meta.url)))

export default defineNuxtConfig({
  components: {
    dirs: [
      {
        path: './components',
        prefix: layerName
      }
    ]
  },
  extends: [
    './collections/topics',
    './collections/articles'
  ],
  i18n: {
    locales: [
      { code: 'en', file: 'en.json' },
      { code: 'fr', file: 'fr.json' },
      { code: 'es', file: 'es.json' },
      { code: 'it', file: 'it.json' }
    ],
    langDir: './locales'
  }
})