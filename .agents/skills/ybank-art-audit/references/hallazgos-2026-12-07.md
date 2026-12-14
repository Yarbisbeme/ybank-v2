# Auditoría visual de Dirección de Arte — 2026-12-07

> **Base auditada:** `dev` en `2f40dc5` (con PRs #188–#193 integrados).
> **Método:** captura real en navegador headless (Playwright sobre Supabase local, escritorio `1440×900` claro + móvil `390×844` claro y oscuro, `0` errores de consola y `0 px` de desborde horizontal) + barrido estático de tokens y patrones sobre `src/app` y `src/components`.
> **Carpeta de evidencia temporal (scratch):** `audit-2026-12-07/` (`01` a `15`).

---

## Resumen ejecutivo: por qué aún se percibe "UI generada por IA"

El barrido estático confirma que los anti-patrones obvios de código bajaron casi a cero (`rounded-full`: **0**, `backdrop-blur`: **0**, `animate-spin/pulse/ping`: **0**, `border-l-4`: **0**, `shadow-md/xl`: **0**, `text-[Npx]`: **0**).
Sin embargo, al inspeccionar las **15 pantallas reales**, cuatro patrones estructurales siguen delatando plantilla SaaS o rompen la confianza en los datos:

1. **Bento de 4 cajas + métricas en trío en Inicio** (`04`, `05`, `06`).
2. **Grupos en tarjetas separadas + cajita gris repetida en cada fila** en Movimientos (`11`).
3. **Números contradictorios dentro de la misma pantalla** por tarjetas bimoneda (`28%` vs `16%` en Inicio; `DOP 101,029.50` vs `86171.1` en Editar cuenta; `5 activas` en Ajustes).
4. **Hojas y pasos con desperdicio vertical o molde genérico:** Onboarding como cajita `Paso 3 de 4` con `<select>` nativos (`03`), y `InboxSheet` móvil con más de la mitad de la pantalla vacía debajo de una tarjeta con monto gris apagado (`12`).

---

## Hallazgos verificados en capturas (ordenados por impacto)

### Bloque 4A — Inicio (`/dashboard`): adiós Bento, paridad móvil y cifra única (`04`, `05`, `06`)
- **Archivos:** `src/components/dashboard/NetWorth/HeroBalance.tsx`, `src/components/organisms/HealthMeter.tsx`, `src/components/accounts/AccountCarousel.tsx`, `src/components/dashboard/MonthlyCategoryBreakdown.tsx`, `src/app/(dashboard)/dashboard/page.tsx`.
- **Evidencia real:** `04-dashboard-desktop-light.png`, `05-dashboard-mobile-light.png`, `06-dashboard-mobile-dark.png`.
- **Observado en pantalla:**
  1. **Contradicción numérica en la misma vista:** `Salud financiera` marca **`28% usado`** (`Disponible DOP 86,171.10`) mientras que 60 px más abajo la barra inferior de `Tus tarjetas` marca **`16%`** (`Usado DOP 18,970.50`) al ignorar el lado en USD de la tarjeta bimoneda (`computeAccountBarModel` recibe `activeMonthSummary` sin `summaries`).
  2. **Salto roto con punto medio en móvil `390 px` (`05`, `06`):** en la barra de la tarjeta, `Límite DOP 120,000.00` cae a una segunda línea empezando por `· Límite...`.
  3. **Composición de plantilla SaaS (`04`):** grilla de 4 cajas cerradas (`Tienes en total` en caja blanca con trío de métricas `2 | 1 | - DOP 7,740.00`, `Salud financiera` en negro, `Actividad reciente` clonando tabs + buscador de `/transactions` en otra caja blanca, y `En qué se fue diciembre` en otra caja blanca).
  4. **Paridad móvil rota (`05`, `06`):** en `390 px`, Inicio oculta `"Este mes"`, oculta el selector `DOP`/`USD` y oculta el desglose mensual por categoría; además varias consultas siguen omitiendo estado de error + `"Reintentar"`.
- **Dirección de rediseño:** Dejar Inicio plano sobre `--canvas` (sin cajas envolviendo `HeroBalance` ni `Actividad reciente`, ni búsqueda duplicada), mostrar la tarjeta protagonista y una única cifra de mes con paridad real en `390 px`, pasar `summaries` a `AccountCarousel` para que `28%` coincida en ambas partes, quitar el `· Límite`, y añadir error + `"Reintentar"` explícito.

### Bloque 4B — Movimientos (`/transactions`) y Buzón (`InboxSheet`) (`11`, `12`)
- **Archivos:** `src/components/Transactions/ClientTransactionTable.tsx`, `src/components/Transactions/TransactionFilterBar.tsx`, `src/components/organisms/MoveRow.tsx`, `src/components/Transactions/InboxSheet.tsx`, `src/components/Transactions/TransferDestinationCard.tsx`, `src/components/Transactions/OwnAccountCard.tsx`, `src/components/Transactions/TransferReceiptFrame.tsx`, `src/components/Transactions/InboundEmailView.tsx`.
- **Evidencia real:** `11-transactions-desktop-light.png`, `12-inbox-sheet-mobile-light.png`.
- **Observado en pantalla:**
  1. **Look AI repetido en `/transactions` (`11`):** cada grupo de fecha va encerrado en su propia caja blanca (`rounded-panel border bg-surface`) con aire entre tarjetas, y cada fila lleva su icono dentro de un cuadrado gris (`rounded-tile bg-surface-sunk`), generando monotonía visual de lista Tailwind genérica. Además persiste deuda de honestidad (`T4.2`: total global junto a suma de 1 página, transferencias pintadas por defecto según `accounts[0]` y filtro `?tagId` invisible en `FilterBar`).
  2. **Espacio muerto y jerarquía invertida en `InboxSheet` móvil (`12`):** el sheet abre a pantalla casi completa (`90vh`) dejando ~55 % de vacío gris debajo del recibo hasta la pista inferior; el monto protagonista (`DOP 1,240.00`) sale en gris apagado (`tone="muted"`) más débil que `FARMACIA CAROL`; las flechas `< 1 de 2 >` miden `24×24px`; `TransferDestinationCard` desalinea título vs pregunta al cambiar destino y `flushPendingDismissals()` interrumpe la ventana de `"Deshacer"`.
- **Dirección de rediseño:** En Movimientos, presentar un libro continuo plano (`border-y border-line bg-surface`) con fechas limpias sobre `--canvas`, sin cajitas grises envolviendo cada icono; alinear alcance del conteo y traspasos neutros. En `InboxSheet`, ajustar la altura al contenido real en móvil (`h-auto` con máximo seguro), subir el monto a tinta principal `--ink`, ampliar botones `<` / `>` a tamaño táctil real y sincronizar `Deshacer` + textos de transferencia.

### Bloque 4C — Onboarding (`/onboarding`), Cuentas y Ajustes (`03`, `07`, `08`, `09`, `10`, `14`, `15`)
- **Archivos:** `src/components/dashboard/OnboardingForm.tsx`, `src/components/accounts/AccountFormWrapper.tsx`, `src/components/accounts/AccountInsightSection.tsx`, `src/components/accounts/CardStatementSheet.tsx`, `src/components/accounts/CardDigitsField.tsx`, `src/components/settings/SettingsHero.tsx`, `src/components/settings/PreferencesSection.tsx`, `src/components/statements/StatementAccountHeader.tsx`.
- **Evidencia real:** `03-onboarding-desktop-light.png`, `07-accounts-desktop-light.png`, `08-accounts-mobile-dark.png`, `09-account-form-sheet-desktop-light.png`, `10-accounts-import-desktop-light.png`, `14-settings-desktop-light.png`, `15-settings-mobile-dark.png`.
- **Observado en pantalla:**
  1. **Onboarding en cajita SaaS (`03`):** tarjeta centrada con `Paso 3 de 4`, los únicos **2 `<select>` nativos** que quedan en toda la app (`Institución`, `Moneda`), sin `YCard` viva al crear tu primera tarjeta, y la contradicción Paso 3 (`Saldo inicial DOP` + `"Guardar cuenta"`) → Paso 4 (`Moneda principal`).
  2. **Tarjeta bimoneda desincronizada en `Editar cuenta` (`09`) y `Ajustes` (`14`, `15`):** en `09`, la preview muestra **`DOP 101,029.50`** mientras `Balance disponible` abajo dice **`86171.1`** (sin formato y con USD sumado). En `14` y `15`, `Ajustes` también muestra **`DOP 101,029.50`** y dice **`5 activas`** contando la subcuenta USD como 5ta cuenta (en realidad hay 4 tarjetas).
  3. **Honestidad en Ajustes → Moneda y Acabados (`14`, `15`, `09`):** `Patrimonio combinado en Inicio` muestra `DOP 213,124.98` sin `"≈"` aunque convierte `USD 1,750.00` a `61.91 DOP/USD`, ignora `include_in_net_worth` en su cálculo en TS y en `AccountFormWrapper` sigue prometiendo desbloqueos ficticios (`30 días`, `1 presupuesto`) en `Metálico` y `Holográfico`. Además `PreferencesSection` (Metas) sigue usando `<input type="number">` en lugar de `AmountInput`.
  4. **Selector de cuenta truncado en `/accounts/import` (`10`):** el `SearchSelect` de ancho `sm:w-60` corta `"Nómina BHD (DOP)"` a `"Nómina BHD... Banco BHD"`.

### Bloque 4D — Tipografía de detalle, asteriscos `*`, `·` encadenados y `text-ink-3` (`02`, `04`, `07`, `10`, `11`, `13`, `14`)
- **Archivos:** `src/components/templates/DashboardShell.tsx`, `src/components/molecules/Field.tsx`, `src/components/accounts/AccountInsightSection.tsx`, `src/components/accounts/NextPaymentBlock.tsx`, `src/components/organisms/YCard.tsx`, `src/shared/i18n/messages/es.json`, `src/shared/i18n/messages/en.json`.
- **Observado:**
  - Fecha en cabecera dice **`Lunes, 7 De Diciembre`** (`capitalize` en cada palabra).
  - Pie global encadena 3 puntos medios: **`YBank · Tus finanzas en DOP y USD · Código fuente · AGPL-3.0`**; `AccountInsightSection` usa `Consumos · diciembre`, `Usado ... · Límite ...`, `· Corta el 15` (también presente en los **20 `·`** inventariados).
  - Formularios (`02`, `03`, `09`, `13`) pintan asteriscos rojos `*` en etiquetas obligatorias (`Nombre de la tarjeta *`, `Importe *`), reforzando aire de formulario estándar en pantallas limpias.
  - Quedan **7 `text-ink-3`** (en placeholders de inputs en `AmountInput`, `Field`, `SearchSelect`, `CommandPalette`, `PreferencesSection` y días fuera de mes en `DatePicker`).
  - Detalles restantes confirmados en código desde `hallazgos-2026-12-02.md`: `"Copiada"` permanente y portapapeles silencioso en `BankEmailsTabPanel` (❓ verificar si PR #168 ya lo cerró o sigue pendiente), `DashboardShell` ocultando `"Instalar app"` en móvil, y enlace AGPL §13 duplicado en Ajustes móvil. *(Nota: `WeeklyActivityChart.tsx` ya fue eliminado del repo).*

---

## Pantallas que ya pasan bien el ojo visual (proteger)
- **Portada (`01-landing-desktop-light.png`):** composición limpia, comprobante DGII real sin jerga falsa, índice `01–04` sobrio, diseñador interactivo con `YCard` viva.
- **Acceso móvil (`02-signin-mobile-light.png`):** ordenado y claro (solo pulir asteriscos `*` si se decide retirarlos).
- **Cuentas (`07-accounts-desktop-light.png`, `08-accounts-mobile-dark.png`)** y **Nuevo movimiento (`13-tx-form-mobile-dark.png`):** muy sólidos en claro y oscuro (solo limpiar `·` encadenados, asteriscos `*` y coherencia de `AccountInsightSection`/`CardStatementSheet`).
