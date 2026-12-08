import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// The .vue files the tests mount for real (#4621 image editor, #4935 save menu + toolbar);
// every other .vue stays stubbed
const MOUNTED_VUE = /\/(Blocks\/Properties\/ImageEditor|Editor\/SaveSplitButton|Editor\/Toolbar)\.vue$/

export default defineConfig({
  plugins: [{
    // Editor extensions import their .vue node views; the unit tests only need the schema (#4436)
    name: 'stub-vue-node-views',
    enforce: 'pre',
    load(id) {
      const path = id.split('?')[0]!
      // Checked on the query-stripped path so plugin-vue's `?vue&type=…` sub-requests pass too
      if (MOUNTED_VUE.test(path)) return null
      if (path.endsWith('.vue')) return 'export default {}'
    }
  }, vue({ include: [MOUNTED_VUE] })],
  resolve: {
    alias: {
      // app-level schema is not part of this layer; tests use a stub
      '~~/server/db/schema': fileURLToPath(new URL('./test/stubs/db-schema.ts', import.meta.url)),
      // Nitro virtual module built from the page tree (#4175); tests use a stub
      '#crouton-pages/app-segments': fileURLToPath(new URL('./test/stubs/app-segments.ts', import.meta.url))
    }
  },
  define: {
    'import.meta.server': false
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'happy-dom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['app/utils/**/*.ts'],
      exclude: ['test/**', 'app/types/**']
    }
  }
})
