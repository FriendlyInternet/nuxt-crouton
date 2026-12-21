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
  extends: [
    './collections/items',
    './collections/admindocs',
    './collections/membernotes'
  ]
})