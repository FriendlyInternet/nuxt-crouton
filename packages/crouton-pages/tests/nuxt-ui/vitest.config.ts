import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'

// Tests that mount real Nuxt UI components (#5738, same setup as crouton-editor's #5620).
// Separate from the main config: there, `ui()` would replace the stubs other tests rely on.
// Listed in the root vitest `projects` so CI's `pnpm test:coverage` runs it; `dts: false`
// keeps it from writing .d.ts files.
export default defineConfig({
  // Its own folder, also when run with `-c` from the package (the `test` script)
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [vue(), ui({ autoImport: { dts: false }, components: { dts: false } })],
  test: {
    name: 'crouton-pages:nuxt-ui',
    include: ['*.test.ts'],
    environment: 'happy-dom',
    globals: true
  }
})
