import { basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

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

  extends: ['./collections/items', './collections/articles'],

  i18n: {
    // No `language` on purpose (#5553): this is the shape the generator writes,
    // and crouton-i18n must fill it in for `<html lang>` to follow the address.
    locales: [{
      code: 'en',
      file: 'en.json'
    }, {
      code: 'nl',
      file: 'nl.json'
    }, {
      code: 'fr',
      file: 'fr.json'
    }],

    langDir: './locales'
  }
})