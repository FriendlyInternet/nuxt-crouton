import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Lets a test run a `.client.ts` plugin (its body is gated on import.meta.client, #5626).
  define: { 'import.meta.client': 'true' },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globals: true
  }
})
