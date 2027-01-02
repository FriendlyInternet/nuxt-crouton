import { createRequire } from 'node:module'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// A built app's server gets `h3` from Nitro (v1), while this package on its own resolves v2.
// Tests use Nitro's own copy, so `getRequestURL` behaves as in production (#6141).
const require = createRequire(import.meta.url)
const nitroH3 = createRequire(require.resolve('nitropack/package.json')).resolve('h3')

// Renders the server/emails/*.vue templates in plain Node (no Nuxt): the same
// @vitejs/plugin-vue the Nitro bundle uses, so what the test renders is what ships.
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { h3: nitroH3 },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.nuxt/**'],
  },
})
