# 07 — Auditoría funcional verificada (Fase 0.5)

> Fecha: 2026-11-25 · Actualizada: **2026-12-01** · Estado: **en curso**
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
| T8 | Etiqueta de un ingreso sin categoría | ⚠️ → ✅ | Decía "TRANSFERENCIA"; hoy dice "Movimiento". Test de `move-row` + E2E `33-date-range-filter` |
| T9 | Traspaso entre monedas desde la UI | ✅ | La tasa se ve, se corrige y se guarda tal cual (`exchange_rate`, `target_amount`); "Llega ≈". E2E `17-card-currency-form` |
| T10 | **Desglose de recibo** (split) | ✅ | El saldo baja por el total y cada ítem guarda su categoría y monto en `transaction_items`; la fila dice "Desglosado · 2 ítems". E2E `19-split-and-filters` |
| T11 | Filtros por **categoría** (incluye ítems de un desglose), **búsqueda** y **etiqueta** | ✅ | Filtrar por la categoría de un ítem muestra solo ese ítem con su monto. E2E `19-split-and-filters` |
| T12 | **Paginación** | ✅ | 10 por página; 23 movimientos en 3 páginas, sin repetir ni perder ninguno. E2E `19-split-and-filters` |
| T13 | Filtro por **rango de fechas** | ✅ | Incluye sus dos extremos y nada más (comparado con la BD); solo inicio = "desde"; un rango vacío lo dice y "Limpiar" devuelve todo; atajo "Hoy". E2E `33-date-range-filter` |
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
| D1 | Trigger de cuenta de efectivo inicial | ⚠️ → ✅ **corregido (#75)** | Buscaba la institución `'Efectivo'` (no existe en ningún entorno; se llama `'Efectivo / Cartera'`) y funcionaba solo por el UUID de respaldo; con otro id cancelaba el registro (FK). Migración `20261129220000_cash_account_institution.sql` + `supabase/tests/cash_account_institution.test.sql` |
| I1 | Ajustes → **Correos del banco**: pasos de Gmail con lo que necesita cada uno (dirección, confirmación, filtro de remitentes), bancos que se leen, estado del reenvío | ✅ | La dirección coincide con `ingestion_addresses`; el filtro es `gmailFilterQuery()`; un paso solo se marca hecho por lo que llegó; error de estado con "Reintentar"; fallo al copiar dicho. E2E `20-bank-emails-settings` |
| I2 | Movimientos → **Por revisar**: confirmar registra (`confirm_inbound_email`), descartar no | ✅ | Correo `recorded` y enlazado al movimiento, saldo comprobado; descartado = `dismissed` sin movimiento. E2E `21-review-queue` |
| I3 | Editor de cuenta → **dígitos de otras tarjetas** | ✅ | Agregar reencola los correos pendientes; quitar no cambia saldos. E2E `22-card-digits` |
| M1 | Moneda principal: Ajustes guardaba en el perfil, la app leía otra copia en el navegador | ❌ → ✅ **corregido (#95)** | Una sola preferencia, la del perfil; se carga al entrar. E2E `23-main-currency` (incluye un navegador sin caché) |
| M2 | El selector DOP \| USD de Inicio no cambiaba la preferencia | ❌ → ✅ **corregido (#95)** | Inicio y Ajustes cambian el mismo dato. E2E `23` |
| M3 | Sin tasa, los totales convertían **1:1** (USD 100 = DOP 100) | ❌ → ✅ **corregido (#95)** | Con tasa: "≈" y qué incluye; sin tasa, cada moneda aparte. Tests de `currency-totals` y `spending` (el bug reproducido) + E2E `23` |
| M4 | Tasa fija de respaldo (60.50, y 58.00 en código muerto) usada sin avisar | ❌ → ✅ **corregido (#95)** | Sin tasa real no se convierte. La tasa vive en Postgres (`market_rates`, `bank_rate()`; pg_cron cada 10 min) y `save_transaction` deriva el otro lado. Los E2E fijan una tasa manual de 60 (`e2e/global-setup.ts`); pruebas en `supabase/tests/exchange_rates.test.sql` |
| M5 | "Con deudas" restaba el saldo a favor de una tarjeta | ⚠️ → ✅ **corregido (#95)** | Solo resta deudas. E2E `23` |
| P1 | Ajustes → Perfil: **nombre** | ✅ | Se guarda y el saludo lo usa. E2E `24-preferences` |
| P2 | Ajustes → Perfil: **teléfono y bio** | ❌ → ✅ **corregido** | Decía "Perfil actualizado" pero no se guardaban (solo se enviaba el nombre). E2E `24` |
| P3 | Ajustes → Metas: **meta mensual** | ❌ → ✅ **corregido** | Decía "Meta mensual guardada" y guardaba 0: la acción ignoraba el campo. Ahora el perfil se valida con `profileUpdateSchema`. Tests + E2E `24` |
| P4 | Ajustes → **tema** oscuro/claro/automático | ✅ | Se guarda en el perfil (`24`), te sigue a otro navegador y no se deshace al navegar (`30-theme-from-profile`); la columna admite `system` (migración `20261130220000`) |
| P5 | Foto de perfil inválida (no es imagen o pesa más de 2 MB) | ✅ | Error claro y no se sube. E2E `24` |
| P6 | Ajustes → Perfil: **idioma** (es / en) | ✅ | Se guarda en `profiles.language`, te sigue a otro navegador y se toma del navegador al registrarse; pantallas, Ajustes, buscador y errores traducidos. E2E `25`, `26`, `27`, `29` (18 tests) |
| O1 | Sin conexión: guardar un movimiento | ⚠️ → ✅ **honesto** | Antes el guardado quedaba en "Guardando..." sin decir nada, en pausa, y se podía perder al cerrar la app. Ahora sin conexión el botón dice "Sin conexión" (desactivado) con una línea que lo explica, lo escrito se conserva y al volver la red se guarda una sola vez. También quitamos la recarga completa al volver la red (`reloadOnOnline` de next-pwa), que borraba el formulario. E2E `34`. **Pendiente:** bandeja de salida con `client_id` (backend listo en #131, doc 01 §A.3) |
| O2 | Sin conexión: filtros de Movimientos | ❌ → ✅ | Antes mostraba la primera página en caché **sin filtrar**. Ahora filtra en memoria lo guardado en el dispositivo (`offline-movements.ts`), lo dice en una línea sobre la lista, tiene su propio texto vacío y se reemplaza por la respuesta del servidor al volver la red. E2E `34` |
| O3 | Sin conexión: abrir o recargar la app | ❓ | El service worker controla la página y guarda `/transactions` en caché, pero Playwright no puede navegar sin conexión; verificar en un dispositivo |
| H1 | Inicio → **salud de crédito** | ❌ → ✅ | Antes el navegador sumaba límites, convertía con la tasa y contaba los días al corte (corte hoy = 30 días; sin día de corte inventaba el 30). Ahora todo sale de `credit_health` (Postgres, doc 09 H1–H6): "Tu corte es hoy / mañana / en N días", sin día de corte no hay aviso, sin tasa no se mezclan monedas. E2E `35`, `15`, `23` |

## Pendiente de verificar (❓)

- **Preferencias**: subir una foto válida (Storage) no tiene test.
- **Moneda sin tasa en pantalla**: cubierto por tests unitarios; el E2E corre siempre con tasa fija.
- **Búsqueda global** (⌘K): solo tiene tests unitarios.
- **Vista móvil** completa (390px): QA manual del dueño en curso.
- **PWA**: instalación y abrir la app sin conexión (O3), en un dispositivo.

## Cómo reproducir

```bash
npx supabase start                      # Supabase local + seed
npm run e2e                             # compila contra local y corre e2e/audit (01 primero)
E2E_SKIP_BUILD=1 npm run e2e -- e2e/audit/01 e2e/audit/19-split   # solo algunos specs, reusando el build
```
