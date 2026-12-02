import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// The public test report (docs/reporte-de-pruebas.md): results only in CI or with ALLURE=1.
const allure = Boolean(process.env.CI || process.env.ALLURE)

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.ts', 'supabase/**/*.test.ts', 'workers/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    ...(allure
      ? { setupFiles: ['allure-vitest/setup'], reporters: ['default', ['allure-vitest/reporter', { resultsDir: 'allure-results' }]] }
      : {}),
    // env.ts validates public vars at import time; tests use fake values.
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
    },
  },
})
