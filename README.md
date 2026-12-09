<div align="center">
  <br />
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/lockup-dark.png" />
    <img src="docs/media/readme/lockup-light.png" alt="YBank" height="52" />
  </picture>

  <p><strong>Tu dinero, claro.</strong></p>

  <p>
    Finanzas personales en pesos dominicanos (DOP) y dólares (USD).<br />
    Sin fines de lucro · Costo de infraestructura $0 · Código abierto (AGPL-3.0).
  </p>

  <p>
    <a href="https://ybankapp.com"><strong>ybankapp.com</strong></a>
    &nbsp;·&nbsp;
    <a href="https://yarbisbeme.github.io/ybank-v2/">Reporte público de pruebas</a>
    &nbsp;·&nbsp;
    <a href="docs/arquitectura/00-BASE.md">Arquitectura</a>
    &nbsp;·&nbsp;
    <a href="LICENSE">Licencia</a>
  </p>

  <p>
    <a href="https://yarbisbeme.github.io/ybank-v2/">
      <img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fyarbisbeme.github.io%2Fybank-v2%2Fbadge.json" alt="Estado de pruebas en producción" />
    </a>
  </p>
</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/hero-dark.png" />
    <img src="docs/media/readme/hero-light.png" alt="Portada de YBank con abanico interactivo de tarjetas en DOP y USD" width="100%" />
  </picture>
</div>

---

## Qué es (y qué no es)

YBank nació para llevar cuentas, tarjetas de crédito y movimientos en República Dominicana con precisión contable y sin complicaciones visuales.

- **No es un banco ni pide tu clave bancaria.** Nunca se conecta con tu usuario de internet banking. Tú anotas o reenvías los avisos de correo de tu banco.
- **Toda la matemática del dinero vive en Postgres.** Saldos, transferencias, tarjetas bimoneda e impuesto DGII (`0.15 %`) corren en funciones SQL atómicas sobre columnas `numeric`, protegidas con RLS y pruebas en base de datos — listo para compartir backend con futuras apps móviles.
- **Ingesta determinista a costo $0.** Los correos reenviados entran por Cloudflare Email Workers hacia Supabase Edge Functions y un parser puro en TypeScript (sin depender de APIs pagas en el flujo normal).
- **Control con juego.** Un sistema visual propio en modo claro y oscuro (`tokens.css`) donde tus tarjetas son el objeto central: puedes diseñar su color, base y acabado, y manipularlas en abanico 3D.

---

## Escenas del producto

### Tarjetas vivas y diseñador en tiempo real

Cada cuenta tiene su propia tarjeta (`YCard` en 5 capas: base, color propio, patrón, acabado mate/metálico/holográfico e iluminación), con soporte para tarjetas duales DOP + USD bajo una misma línea de crédito.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/designer-dark.png" />
    <img src="docs/media/readme/designer-light.png" alt="Diseñador interactivo de tarjetas en YBank" width="100%" />
  </picture>
</div>

### Correos bancarios, desglose y DGII al centavo

Los avisos bancarios aterrizan en el buzón para confirmarlos con un toque. En transferencias a terceros, la base de datos calcula y desglosa automáticamente el `0.15 %` de la DGII, y las compras permiten dividirse en ítems cuya suma siempre cuadra al centavo.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/receipt-dark.png" />
    <img src="docs/media/readme/receipt-light.png" alt="Comprobante de transferencia con impuesto DGII 0.15% desglosado" width="100%" />
  </picture>
</div>

### Diseñado desde móvil (`390 px`)

Navegación, abanico borde a borde, comprobantes planos y acceso pensados para usarse con una sola mano y revisados en modo claro y oscuro antes de cada PR.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/readme/mobile-triptych-dark.png" />
    <img src="docs/media/readme/mobile-triptych-light.png" alt="Tríptico móvil de YBank: portada, comprobante DGII e inicio de sesión" width="100%" />
  </picture>
</div>

---

## Pruebas y reporte público

Cada cambio ejecuta la suite completa en su PR. Cada release a `main` (lo que corre en [ybankapp.com](https://ybankapp.com)) publica además un reporte público en GitHub Pages — **incluidos los fallos, si los hubiera**, a costo `$0`:

<div align="center">
  <a href="https://yarbisbeme.github.io/ybank-v2/">
    <img src="https://yarbisbeme.github.io/ybank-v2/og.png" alt="Resumen público de pruebas unitarias, SQL y E2E de la versión en producción de YBank" width="680" />
  </a>
</div>

<br />

- **Qué se verifica en cada cambio (`.github/workflows/ci.yml`):**
  1. **Unitarias (`Vitest`):** lógica pura de dominio, parser determinista de correos, cálculos en centavos, formularios e i18n.
  2. **Base de datos (`npm run test:sql`):** triggers, invariantes de saldo, impuesto DGII y políticas RLS contra PostgreSQL local (`supabase/tests/`).
  3. **Punta a punta (`Playwright`):** flujos reales completos contra un stack desechable de Supabase local, con usuarios de prueba aislados y sin datos reales.
- **Cómo se arma la portada pública (`scripts/test-report/`):** tras correr `verify` y `e2e`, el job `report` genera el sitio con **Allure 3**, reemplaza su portada con la identidad y los tokens vivos de `src/styles/tokens.css` (`cover.mjs`), elimina el rastreo de Google Analytics que Allure inyecta por defecto, actualiza `badge.json` y fotografía la tarjeta `og.png` (`og-image.mjs`).

Detalle completo en [`docs/reporte-de-pruebas.md`](docs/reporte-de-pruebas.md).

---

## Arquitectura y stack

```mermaid
flowchart LR
  User["Navegador / PWA (Next.js 16 · React 19)"] -->|"RPCs atómicas + RLS · IndexedDB cache"| DB["Supabase (Postgres numeric · Auth · Storage)"]
  BankMail["Correos del banco (reenvío)"] -->|"Cloudflare Email Worker"| Edge["Supabase Edge Functions (receive / process)"]
  Edge -->|"Parser determinista TS"| DB
```

### Stack actual

| Capa | Tecnología | Uso real en YBank |
| :--- | :--- | :--- |
| **Frontend** | Next.js 16 (App Router) · React 19 · TypeScript | Renderizado híbrido, rutas `(auth)` / `(dashboard)`, tipado estricto y PWA |
| **Diseño e i18n** | Tailwind CSS 4 · `tokens.css` · `lucide-react` · `next-intl` | Sistema propio *Control con juego*, modo claro/oscuro y español/inglés |
| **Estado y caché** | TanStack Query + IndexedDB (`idb-keyval`) · Zustand · Zod 4 | Caché persistente por cliente y validación estricta de formularios |
| **Backend y dinero** | Supabase (Postgres · Auth · RLS · Edge Functions) | Aritmética contable en `numeric`, RPCs atómicas e historial verificable |
| **Ingesta** | Cloudflare Email Workers · `postal-mime` · `htmlparser2` | Recepción de correos a `$0` y extracción determinista por banco |
| **Calidad** | Vitest · `supabase test db` · Playwright · Allure | Pruebas unitarias, SQL y E2E sobre Supabase local con reporte en Pages |

### Documentación de arquitectura

Todas las decisiones estructurales viven en [`docs/arquitectura/`](docs/arquitectura/):

- [`00-BASE.md`](docs/arquitectura/00-BASE.md) — Base de arquitectura y reglas del proyecto
- [`01-OFFLINE-E-INGESTA.md`](docs/arquitectura/01-OFFLINE-E-INGESTA.md) — Estrategia offline y origen de los datos
- [`02-HALLAZGOS-BD.md`](docs/arquitectura/02-HALLAZGOS-BD.md) — Esquema real de base de datos y auditoría SQL
- [`03-IMPUESTO-TRANSFERENCIAS.md`](docs/arquitectura/03-IMPUESTO-TRANSFERENCIAS.md) — Regla del impuesto a transferencias (DGII)
- [`04-MULTI-FRONTEND.md`](docs/arquitectura/04-MULTI-FRONTEND.md) — Lógica en Postgres compartida entre web y móvil
- [`05-INFRAESTRUCTURA-GRATUITA.md`](docs/arquitectura/05-INFRAESTRUCTURA-GRATUITA.md) — Arquitectura operativa a costo `$0`
- [`06-MOTOR-DE-INGESTA.md`](docs/arquitectura/06-MOTOR-DE-INGESTA.md) — Motor de ingesta y parser de correos bancarios
- [`07-AUDITORIA-FUNCIONAL.md`](docs/arquitectura/07-AUDITORIA-FUNCIONAL.md) — Estado verificado de cada flujo en la app
- [`08-FLUJO-DE-TRABAJO.md`](docs/arquitectura/08-FLUJO-DE-TRABAJO.md) — Ramas (`feature/* → dev → main`), PRs y despliegue
- [`09-TARJETAS-DE-CREDITO.md`](docs/arquitectura/09-TARJETAS-DE-CREDITO.md) — Tarjetas de crédito bimoneda, corte y pago mínimo

---

## Correrlo en local

Requisitos: **Node 22** (`.nvmrc`), Docker y Supabase CLI.

1. **Instalar dependencias:**
   ```bash
   npm ci
   ```
2. **Levantar Supabase local** (aplica migraciones de `supabase/migrations/` y datos de referencia de `supabase/seed.sql`):
   ```bash
   npx supabase start
   npx supabase status
   ```
3. **Configurar variables de entorno:** copia [`.env.example`](.env.example) a `.env.local` y completa al menos la URL y clave pública local que reportó `npx supabase status`:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<PUBLISHABLE_KEY>
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   ```
4. **Iniciar la aplicación:**
   ```bash
   npm run dev
   ```

### Comandos principales

| Comando | Qué hace |
| :--- | :--- |
| `npm run dev` | Servidor local de desarrollo en `:3000` (webpack por `next-pwa`) |
| `npm run typecheck` | Verificación estática de tipos (`tsc --noEmit`) |
| `npm test` | Pruebas unitarias con Vitest |
| `npm run test:sql` | Pruebas SQL de triggers y políticas RLS en `supabase/tests/` |
| `npm run lint` | ESLint del proyecto |
| `npm run build` | Build de producción (valida variables en `src/shared/config/env.ts`) |
| `npm run e2e` | Suite Playwright en `:3100` contra Supabase local |

---

## Licencia

Copyright (C) 2026 Yarbis Beltre Mercedes

Este programa es software libre: puedes redistribuirlo y/o modificarlo bajo los términos de la
**GNU Affero General Public License** publicada por la Free Software Foundation, ya sea la versión 3
de la licencia o (a tu elección) cualquier versión posterior. Texto completo en [`LICENSE`](LICENSE).

En resumen: puedes usar, estudiar, modificar y compartir YBank. Si ofreces una versión modificada
como servicio web, debes publicar su código fuente bajo la misma licencia. El nombre y el logo de
YBank no están incluidos en la licencia.
