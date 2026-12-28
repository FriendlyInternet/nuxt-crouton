import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  // .vue component tests mount the real file (#5923), as crouton-assets does
  plugins: [vue()],
  test: {
    include: ['__tests__/**/*.test.ts', 'app/composables/__tests__/**/*.test.ts', 'app/components/__tests__/**/*.test.ts', 'server/**/__tests__/**/*.test.ts'],
    environment: 'happy-dom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['app/composables/**/*.ts'],
      exclude: ['app/composables/__tests__/**']
    }
  },
  resolve: {
    alias: { '#imports': resolve(import.meta.dirname, 'server/__tests__/helpers/imports-stub.ts') }
  }
})
