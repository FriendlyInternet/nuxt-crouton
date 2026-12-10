import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      // Same runtime the Nuxt UI module aliases `#ui` to, so `formStateInjectionKey` matches (#5132)
      '#ui': resolve(import.meta.dirname, 'node_modules/@nuxt/ui/dist/runtime'),
      '#build/crouton-collection-forms.mjs': resolve(import.meta.dirname, 'tests/components/mocks/collection-forms.ts')
    }
  },
  test: {
    include: [
      'app/composables/__tests__/**/*.test.ts',
      'app/utils/__tests__/**/*.test.ts',
      'server/utils/__tests__/**/*.test.ts',
      'tests/**/*.test.ts'
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.nuxt/**',
      'tests/nuxt-runtime/**'
    ],
    environment: 'happy-dom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['app/composables/**/*.ts'],
      exclude: ['app/composables/__tests__/**']
    }
  }
})