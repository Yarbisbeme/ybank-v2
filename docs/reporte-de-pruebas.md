# Reporte público de pruebas

**Dónde:** https://yarbisbeme.github.io/ybank-v2/ (enlazado desde el README).

Cada push a `dev` publica el resultado de las pruebas unitarias (Vitest) y de punta a punta
(Playwright) de ese cambio, **también cuando fallan**: el reporte muestra lo que pasó, no lo que nos
gustaría. Costo: $0 (GitHub Actions y GitHub Pages en un repo público).

## Cómo se arma

1. **Resultados.** En CI (o con `ALLURE=1` en local), `allure-vitest` y `allure-playwright` escriben
   en `allure-results/` (`vitest.config.ts`, `playwright.config.ts`). Los jobs `verify` y `e2e` los
   suben como artefactos.
2. **Reporte.** El job `report` (`.github/workflows/ci.yml`, solo en push a `dev`) los junta y corre
   `npx allure generate allure-results` con `allurerc.mjs` (nombre, logo, español).
3. **Portada.** `node scripts/test-report/cover.mjs` (probado en `cover.test.ts`):
   - escribe `test-report/index.html` con la identidad de YBank: los colores salen de
     `src/styles/tokens.css` en cada corrida (claro y oscuro), con la cifra protagonista
     ("643 de 643") y unitarias y E2E por separado;
   - **quita el Google Analytics que Allure inyecta** en su HTML (no tiene opción para apagarlo) y
     **falla si queda algún rastreador**, para no rastrear a quien abra el reporte;
   - falla si no hay resultados, para no publicar un "0 de 0";
   - escribe `badge.json` (insignia del README vía shields.io: aprobadas/total, en `--credit` o
     `--debit`) y las etiquetas `og:` para que un enlace compartido (LinkedIn, WhatsApp) muestre
     una tarjeta con la cifra real.
4. **Imagen para compartir.** `node scripts/test-report/og-image.mjs` fotografía con Chromium la
   tarjeta de 1200 × 630 (`og.png`). La URL absoluta sale de `actions/configure-pages`.
5. **Publicación.** `actions/upload-pages-artifact` + `actions/deploy-pages`.

Dónde se ve: el README (insignia y enlace) y el pie de la portada de la app ("Pruebas", junto a
"Código fuente").

Allure 3 no permite cambiar sus colores (solo claro, oscuro o automático), por eso la identidad vive
en la portada y en el logo; no se pisa su CSS, que cambiaría con cada versión.

## Verlo en local

```bash
ALLURE=1 npm test                       # unitarias
ALLURE=1 E2E_SKIP_BUILD=1 npx playwright test e2e/audit/01 e2e/audit/20
npx allure generate allure-results && node scripts/test-report/cover.mjs
npx allure open test-report/allure      # o servir test-report/ con cualquier servidor estático
```

## Privacidad

El reporte es público. Las pruebas de punta a punta corren contra un Supabase **local** creado en
el CI, con usuarios desechables (`audit+…@ybank.test`, contraseña fija de prueba) y la clave pública
por defecto del stack local: ni datos reales ni secretos. Las capturas y trazas solo se guardan
cuando una prueba falla. Si una prueba nueva escribe algo sensible en un campo, aparecerá en los
pasos del reporte: no lo hagas.

## Configuración única (dueño del repo)

- **Settings → Pages → Source: "GitHub Actions".**
- **Settings → Environments → `github-pages` → Deployment branches:** agregar `dev` (por defecto
  solo se permite la rama principal).
