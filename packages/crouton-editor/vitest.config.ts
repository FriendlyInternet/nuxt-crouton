import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  test: {
    // tests/ (unit, DOM) and test/ (server-path; files pin `@vitest-environment node`)
    include: ['tests/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.nuxt/**',
      // Real Nuxt UI components: its own config (tests/nuxt-ui/vitest.config.ts, #5620)
      'tests/nuxt-ui/**'
    ],
    environment: 'happy-dom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['app/utils/**/*.ts'],
      exclude: ['tests/**', 'node_modules/**']
    }
  }
})
