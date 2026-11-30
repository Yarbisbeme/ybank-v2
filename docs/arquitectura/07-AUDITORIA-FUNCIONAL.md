# 07 — Auditoría funcional verificada (Fase 0.5)

> Fecha: 2026-11-25 · Actualizada: **2026-11-29** · Estado: **en curso**
> Método: la app en **build de producción** (`next build` + `next start`) contra **Supabase local** (`supabase start`, esquema de las migraciones + `seed.sql` con bancos y categorías). Un usuario de prueba nuevo. Los recorridos son tests de Playwright en `e2e/audit/`, y los saldos se comprueban **en la base de datos**, no solo en pantalla.
> Leyenda: ✅ funciona (verificado) · ⚠️ funciona a medias · ❌ roto · ❓ no verificado todavía

## Resultados

| # | Flujo | Estado | Evidencia |
|---|---|---|---|
| A1 | Landing carga sin errores de JS | ✅ | `01-landing` |
| A2 | Registro con email | ✅ | Usuario creado; redirige a `/onboarding` |
| A3 | **Onboarding de usuario registrado con email** | ❌ → ✅ **corregido** | El formulario enviaba `password: ''`; el esquema Zod (commit `fbc3085`, 27-jun) lo rechazaba y el botón quedaba en "Sincronizando..." para siempre. **Nadie que se registrara con email podía terminar el onboarding.** Corregido + test de regresión (`src/lib/validation.test.ts`). **Verificado también a mano en el Preview de Vercel contra la BD de producción.** |
| A4 | Onboarding: reintento tras un error | ✅ (2.4) | Antes cada intento creaba **otra cuenta**. Ahora la contraseña va primero y `complete_onboarding()` crea la cuenta y completa el perfil en una transacción; un reintento devuelve la cuenta existente. Verificado en `supabase/tests/complete_onboarding.test.sql` y E2E 01. |
| A5 | Dashboard tras onboarding | ✅ | Capital, tarjetas, actividad semanal y lista coinciden con la BD |
| T1 | Crear gasto | ✅ | 25,000 → 23,500 en la BD; aparece en la lista con su categoría |
| T2 | Crear ingreso | ✅ | 23,500 → 26,500 |
| T3 | Crear traspaso entre cuentas propias | ⚠️ → ✅ **corregido** | Cobraba el impuesto DGII, que por ley no aplica a cuentas propias (doc 03). Ahora el origen baja exactamente lo enviado. E2E `02` ("own-account transfer is not taxed") |
| T5 | **Editar monto de un traspaso** | ❌ → ✅ **corregido** | B2: los ítems automáticos se perdían al editar. E2E `03` ("edit transfer amount updates the destination", "B2: transfer edit keeps its automatic items") |
| T4 | Editar monto de un gasto | ✅ | Saldo ajustado exactamente por la diferencia |
| T6 | Borrar gasto | ✅ | El saldo se restituye |
| T7 | Filtros por tipo (Ingresos / Gastos / Traspasos / Global) | ✅ | Cada pestaña muestra solo lo que corresponde |
| T8 | Etiqueta de un ingreso sin categoría | ⚠️ → ✅ en el código, ❓ sin test | Decía "TRANSFERENCIA"; hoy `move-row.ts` muestra "Movimiento". Ningún test lo cubre todavía |
| T9 | Traspaso entre monedas desde la UI | ✅ | La tasa se ve, se corrige y se guarda tal cual (`exchange_rate`, `target_amount`); "Llega ≈". E2E `17-card-currency-form` |
| T10 | **Desglose de recibo** (split) | ✅ | El saldo baja por el total y cada ítem guarda su categoría y monto en `transaction_items`; la fila dice "Desglosado · 2 ítems". E2E `19-split-and-filters` |
| T11 | Filtros por **categoría** (incluye ítems de un desglose), **búsqueda** y **etiqueta** | ✅ | Filtrar por la categoría de un ítem muestra solo ese ítem con su monto. E2E `19-split-and-filters` |
| T12 | **Paginación** | ✅ | 10 por página; 23 movimientos en 3 páginas, sin repetir ni perder ninguno. E2E `19-split-and-filters` |
| S1 | Cerrar sesión | ✅ | |
| S3 | Login con Google | ❌ → ✅ **corregido** | En el Preview de Vercel redirigía a `localhost:3000` (la URL de regreso salía de `NEXT_PUBLIC_SITE_URL`). Ahora sale del host de la petición. Verificado: test E2E local + **prueba manual en el Preview de Vercel contra la BD de producción (2026-11-25)**. |
| S4 | Sesión vencida o login con Google sin terminar | ❌ → ✅ **corregido (hotfix #17)** | En producción causaba un **bucle infinito** entre `/dashboard` y `/sign-in` (`ERR_TOO_MANY_REDIRECTS`): el proxy contaba como sesión la cookie PKCE y las sesiones vencidas. Reproducido en local (19 redirecciones) y corregido (1). Tests: `src/shared/auth/route-gate.test.ts`, `e2e/audit/05-stale-auth-cookie.spec.ts`. **Login con Google verificado a mano en producción (incógnito) y en staging.** |
| S2 | Rutas protegidas sin sesión | ✅ | `/dashboard`, `/accounts`, `/transactions`, `/settings`, `/onboarding` → `/sign-in` |
| N1 | Cuentas: crear, editar, archivar y personalizar | ✅ | Estilo de 5 capas (`06-card-style`), saldo editado como ajuste (`07-account-balance`), archivar (`18`) |
| N2 | La misma tarjeta entre Inicio y Cuentas; transiciones; pulsar e inspeccionar | ✅ | `09-card-continuity`, `07-page-transitions`, `11-lists-and-presses`, `12-card-inspect` |
| N3 | Métricas del mes de una cuenta (en Postgres) | ✅ | `08-monthly-metrics` |
| K1 | Tarjeta de crédito: límite obligatorio y saldo como "disponible" | ✅ | `10-credit-card` |
| K2 | Tarjeta **bimoneda** como una sola tarjeta; disponible ≈, deudas por moneda, saldo a favor aparte | ✅ | `13-dual-currency-card`, `15-credit-card-unified` (doc 09, T4a) |
| K3 | **Próximo pago**, hoja Pagar (abre en "Al corte"), Registrar corte; sin comisión DGII desde efectivo | ✅ | `16-next-payment` (T4b) |
| K4 | Formulario de movimientos: tarjeta → DOP \| USD | ✅ | `17-card-currency-form` (T4c) |
| K5 | Crear y editar bimoneda en un formulario; unir una tarjeta en dólares existente; archivar ambas partes | ✅ | `18-dual-card-editor` (T4d) |
| U1 | Cuenta creada como `savings` en el onboarding | ⚠️ → ✅ **corregido** | Mostraba "DEBIT"; hoy "Ahorro" (`getAccountTypeLabel`, tests de `y-card`) |
| U2 | Contador de ítems del traspaso | ⚠️ → ✅ **corregido** | La errata "2 ÍT_EMS" ya no existe; `formatItemCount` ("2 ítems"), visto en `19` |
| U3 | Desplegables | ⚠️ → ✅ **corregido** | `SearchSelect`: combobox + listbox + `option`, con teclado. Todos los E2E lo usan por rol |
| U4 | Landing | ⚠️ → ✅ **rehecha** | Mostraba un nombre real en una tarjeta de ejemplo y textos de marketing de banco que no correspondían a la app. La portada nueva solo afirma funciones verificadas (las demás, como "Próximamente"), marca la demo como "Ejemplo" y no usa datos reales. E2E `14-landing`. |
| C1 | Cuenta en USD: crear y ver su saldo | ✅ | Creada desde el editor en el Inicio: la BD guarda `USD` y el saldo, y el total la muestra aparte de los pesos. E2E `13-usd-accounts`. |
| D1 | Trigger de cuenta de efectivo inicial | ⚠️ → **corregido en #75** | Buscaba la institución `'Efectivo'` (no existe en ningún entorno; se llama `'Efectivo / Cartera'`) y funcionaba solo por el UUID de respaldo; con otro id cancelaba el registro (FK). Migración `20261129220000_cash_account_institution.sql` + `supabase/tests/cash_account_institution.test.sql`. Se aplica a staging tras el merge y a producción en el próximo release |

## Pendiente de verificar (❓)

- **Preferencias** (`/settings`): perfil, avatar, **moneda global** (cambia todos los totales) y tema.
- **Filtro por rango de fechas** en Movimientos.
- **Búsqueda global** (⌘K): solo tiene tests unitarios.
- **Vista móvil** completa (390px): hoy solo está probada la inspección de la tarjeta.
- **PWA**: instalación y **uso sin conexión**.
- **Score Shield / salud de crédito**: la cifra cuenta la deuda en dólares (`15`), pero no hay un recorrido completo.
- T8: test de la etiqueta de un ingreso sin categoría.

## Cómo reproducir

```bash
npx supabase start                      # Supabase local + seed
npm run e2e                             # compila contra local y corre e2e/audit (01 primero)
E2E_SKIP_BUILD=1 npm run e2e -- e2e/audit/01 e2e/audit/19-split   # solo algunos specs, reusando el build
```
