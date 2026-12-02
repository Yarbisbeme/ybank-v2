import { defineConfig } from 'allure'

// The public test report (docs/reporte-de-pruebas.md). Allure offers no colour options, so the
// YBank identity lives in the cover page (scripts/test-report/cover.mjs); here: name, logo, Spanish.
export default defineConfig({
  name: 'YBank · Pruebas',
  output: './test-report/allure',
  plugins: {
    awesome: {
      options: {
        reportName: 'YBank · Pruebas',
        singleFile: false,
        // Used as a URL next to the report: scripts/test-report/cover.mjs copies the Y there.
        logo: './ybank-y.svg',
        theme: 'auto',
        reportLanguage: 'es',
        groupBy: ['parentSuite', 'suite'],
      },
    },
  },
})
