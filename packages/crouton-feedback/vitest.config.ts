import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // Set by the module's nitro:config hook at build time (#4895); tests mock it.
      '#crouton-feedback/server-auth': fileURLToPath(new URL('./src/runtime/server/utils/serverAuth.ts', import.meta.url))
    }
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globals: true
  }
})
