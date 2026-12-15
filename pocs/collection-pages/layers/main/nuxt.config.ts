import { basename } from 'path'

const layerName = basename(__dirname)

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