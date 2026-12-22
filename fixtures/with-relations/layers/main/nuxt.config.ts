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
    './collections/categories',
    './collections/products'
  ]
})