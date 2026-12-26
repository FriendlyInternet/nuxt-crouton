import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      'packages/*/vitest.config.ts',
      'packages/crouton-core/tests/nuxt-runtime/vitest.config.ts',
      'packages/crouton-editor/tests/nuxt-ui/vitest.config.ts',
      'packages/crouton-pages/tests/nuxt-ui/vitest.config.ts',
      'apps/velo/vitest.config.ts',
      'apps/kdm/vitest.config.ts'
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.nuxt/**'
    ]
  }
})