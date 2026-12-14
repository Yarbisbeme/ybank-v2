# Catálogo de Hallazgos — Auditoría de Dirección de Arte (2026-12-02)

> **Base auditada:** rama `dev` en `7d24d86` (`2026-12-02`).  
> **Criterios:** Examen de director de arte Q1–Q12 ([ybank-design/SKILL.md](../../ybank-design/SKILL.md)), [sistema-visual.md](../../ybank-design/references/sistema-visual.md), [decisiones.md](../../ybank-design/references/decisiones.md) y `src/styles/tokens.css`.  
> **Nota de estado:** todos los hallazgos están verificados en código/tokens/cálculo de contraste (`✅`); las capturas en vivo (escritorio claro, móvil 390 px, oscuro) quedan pendientes de verificar en cada PR (`❓`).

---

## Track 1 — Sistema visual, contraste AA y honestidad de `HealthMeter` *(PR #160 + borrador PR #161)*

### Contraste AA roto en tema oscuro y superficies invertidas
- [x] **T1.1 · `Button` `danger` sin contraste en oscuro** *(PR #161)* — `src/components/atoms/Button.tsx:14` y `src/styles/tokens.css`.
  - **Observado:** `danger: 'bg-debit text-white hover:opacity-90'`. En oscuro `--debit` es `#f97066`; `#ffffff` sobre `#f97066` da **2.79:1** (falla WCAG AA 4.5:1) porque `--debit` no tiene `--debit-ink` equivalente a `--action-ink`.
  - **Viola:** Q11 (Móvil y oscuro), SKILL §9 (Contraste AA).
  - **Dirección:** Definir token `--debit-ink` (`#ffffff` claro / `#0e0e10` oscuro) y aplicarlo en `Button` (`text-debit-ink`).

- [x] **T1.2 · `NavCount` e `InboxTriggerButton` ilegibles en oscuro** *(PR #161)* — `src/components/organisms/NavCount.tsx:18`, `src/components/Transactions/InboxTriggerButton.tsx:31`, `src/styles/tokens.css`.
  - **Observado:** `bg-pending text-white`. En oscuro `--pending` es `#fdb022`; texto blanco sobre `#fdb022` da **1.84–1.88:1** de contraste.
  - **Viola:** Q11, SKILL §9.
  - **Dirección:** Usar token `--pending-ink` (`#ffffff` en claro, `#0e0e10` en oscuro).

- [x] **T1.3 · `Toast` oscuro deslumbra/pinta verde `richColors`, pierde contraste y usa `--lime` + barra lateral de 6px** *(PR #161)* — `src/app/layout.tsx:71`, `src/components/atoms/Toast.tsx`, `src/styles/tokens.css`.
  - **Observado:** `.toast-ybank` invertía a hueso `#f4f3ef` en oscuro, `layout.tsx` pasaba `richColors` (renderizando `#001f0f` verde oscuro con texto verde ilegible en oscuro), y `.toast-ybank-success::before` agregaba barra `6px` en `--lime` en éxitos cotidianos.
  - **Viola:** Q11 (oscuro cómodo sin flash blanco), SKILL §9, Anti-patrón #7 y regla de `--lime`.
  - **Dirección:** Quitar `richColors` en `layout.tsx`, mantener toast claro sobre tinta `#0e0e10` y oscuro sobre `--surface-raised` (`#202024` + `--line-strong`), retirar la barra `--lime` y usar `--credit` para confirmar.

- [x] **T1.4 · `Switch` apagado casi invisible en oscuro** *(PR #161)* — `src/components/atoms/Switch.tsx:50`.
  - **Observado:** En estado `checked=false` en tema oscuro pinta pulgar `bg-surface` (`#17171a`) sobre pista `bg-surface-sunk` (`#0a0a0c`), contraste **1.11:1**.
  - **Viola:** Q11, SKILL §9.
  - **Dirección:** Usar token `--switch-thumb-off` (`#ffffff` claro / `#a3a29c` oscuro).

- [x] **T1.5 · `LeafWave` dentro de `Button loading` reemplazado por líquido real** *(PR #160: `BusyLiquid`)* — `src/components/atoms/Button.tsx`, `src/components/atoms/BusyLiquid.tsx`, `src/lib/card-liquid.ts`.
  - **Observado:** Antes mostraba `LeafWave` `progress={65}` en recuadro gris `bg-surface-sunk` (`1.23:1`).
  - **Dirección:** Reemplazado por `BusyLiquid` meciéndose suavemente abajo del botón sin aparentar avance.

### Honestidad y contraste de `HealthMeter` / `CreditHealthBento`
- [x] **T1.6 · `HealthMeter` inventaba `"100 / 100"` y fallaba contraste en claro sobre `.health-card-ink`** *(PR #161)* — `src/components/organisms/HealthMeter.tsx`, `src/components/dashboard/CreditHealthBento.tsx`, `src/components/organisms/health-meter.ts`, `src/styles/tokens.css`.
  - **Observado:** Inventaba `"100 / 100"` sin tarjetas, sin límite o ante error; `.health-card-ink` en claro usaba `--credit`/`--pending`/`--debit` de modo claro (~2.9–3.5:1), enlace azul `#7c9bff`, y `<Skeleton>` casi blanco sobre negro.
  - **Dirección:** Estado explícito sin nota inventada para `noCards`, `noLimit`, `error` y `rateUnavailable` + `"Reintentar"`, lenguaje `% usado`, tokens luminosos en `.health-card-ink` y enlace en tinta.

### Primitivas (`YCard`, `Segmented`, `AmountInput`, `tokens.css`)
- [x] **T1.7 · `YCard` con `uppercase`, texto duplicado sin banco y `waves` sin `viewBox`** *(PR #161)* — `src/components/organisms/YCard.tsx`, `src/components/organisms/y-card.ts`.
- [x] **T1.8 · `Segmented` con tamaños invertidos y onda azul decorativa** *(onda quitada en PR #160; tamaños `label` < `small` alineados en PR #161)* — `src/components/molecules/Segmented.tsx`.
- [x] **T1.9 · `AmountInput` desalineado (`h-11` vs `h-10`)** *(PR #161: llevado a `h-10`; foco reforzado de inputs queda para refuerzo transversal si aplica)* — `src/components/molecules/AmountInput.tsx:102`.
- [x] **T1.10 · Token inexistente `--duration-enter` en `.y2-tab-panel`** *(PR #161: regla eliminada, sin animación por presencia)* — `src/styles/tokens.css`.

---

## Track 2 — Reescribir piezas que parecen plantilla SaaS

- [x] **T2.1 · Portada (`LandingTemplate`, `LandingHero`, `LandingCardDesigner`) con anti-patrones explícitos y rotura en oscuro** *(PR #164 + PR #170 + PR #172)* — `src/components/templates/LandingTemplate.tsx`, `src/components/templates/LandingHero.tsx`, `src/components/templates/LandingCardDesigner.tsx`, `src/styles/tokens.css`.
  - **Resuelto:** header sólido sin `backdrop-blur` manteniendo `<YMark lockup size={28} />`, swatches en `rounded-control`, CTA principal y de cierre en `--action`, retirados los chips `"Ejemplo"` y `"Próximamente"`, corregido recorte lateral de `CardStack` en `LandingHero` (`lg:grid-cols-12` + `cardWidth={310}` en escritorio, `-mx-5` en móvil), banda `.ink-band` oscura en claro / `--surface` en tema oscuro, y rediseño completo de `"Lo que ya hace"` (comprobante real DGII/correo + índice `01–04`) + `"Por qué puedes confiar"` (titular protagonista + grilla `2×2` densa en móvil).

- [x] **T2.2 · Acceso (`AuthShell`, `sign-in`, `sign-up`) con señal bancaria falsa, sin identidad móvil y error acoplado a contraseña** *(PR #164 + PR #170)* — `src/components/templates/AuthShell.tsx`, `src/app/(auth)/sign-in/page.tsx`, `src/app/(auth)/sign-up/page.tsx`, `src/shared/i18n/messages/*.json`.
  - **Resuelto:** `bankName` genérico (`"Tu banco"` / `"Your bank"`) sin chip `"Ejemplo"`, tarjeta e identidad YBank visibles también en móvil/tablet (`< lg`), errores globales en bloque `role="alert"` encima del submit sin `aria-invalid` en contraseña ni toast duplicado, y toggle mostrar/ocultar + placeholders de ejemplo en registro.

- [x] **T2.3 · Buscador rápido (`CommandPalette`) parece tabla genérica con ruido azul** *(PR #162, fusionado)* — `src/components/organisms/CommandPalette.tsx`, `command-palette.ts`, `CategoryChip.tsx`.
  - **Resuelto:** seña plana de color en cuentas (sin fatiga de mini-tarjetas en listas, `decisiones.md` `2026-12-02`), fechas `shortDate`, cero `"Filtrar"` azul repetido, `<kbd>` chips y ARIA `combobox`/`listbox`/`option`.

- [x] **T2.4 · `TransactionDetailView` y `ExpenseSplitSection`: icono en cajita, card-dentro-de-card y 3 cajas anidadas** *(PR #162, fusionado)* — `src/components/Transactions/TransactionDetailView.tsx`, `transaction-detail.ts`, `TransactionModalWrapper.tsx`, `ExpenseSplitSection.tsx`.
  - **Resuelto:** comprobante plano con fecha, etiquetas (`extractTransactionTagNames`), mini-tarjeta en el detalle, filete punteado, soporte de gastos desglosados y traspasos con subtransacciones DGII (`resolveDetailMeta`); `ExpenseSplitSection` plano sobre `Sheet` con `--pending` mientras faltan ítems y `--debit` solo si excede.

- [x] **T2.5 · Apariencia (`AppearanceTabPanel` + `HomePreviewSkeleton`): shimmer infinito y swatches HEX de documentación** *(PR #181, abierto hacia `dev`)* — `src/components/settings/AppearanceTabPanel.tsx` y `src/components/organisms/HomePreviewSkeleton.tsx`.
  - **Resuelto:** Eliminado todo `<Skeleton>` con `animate-skeleton`, el chip decorativo `bg-lime` y la grilla técnica de 10 HEX crudos (`THEME_PALETTES`); añadido `<Segmented<AppearancePreviewMode>>` explícito (`Hueso` / `Tinta` / `Automático`), `<YMark>` en cabecera y contraste dinámico de la tarjeta en miniatura con `getCardTextTone`, conservando `themeLiquidFrames` y actualizado E2E (`43-theme-ink.spec.ts`, `48-track2c-appearance-tour.spec.ts`).

- [x] **T2.6 · `AppTour`: tooltip genérico con halo y sin manejo de foco** *(PR #181, abierto hacia `dev`)* — `src/components/organisms/AppTour.tsx`.
  - **Resuelto:** Recorte SVG `<mask>` (`fill="black"`) 100 % transparente y sin `backdrop-blur` ni velo borroso sobre la superficie enfocada; borde sólido `border-2 border-action` (sin `ring-4 ring-action/15`), popover `bg-surface-raised` con `<YMark size={16} tone="action" />` junto a `Paso X de 6`, foco al abrir, focus-trap (`Tab` / `Shift+Tab`), `Escape` y restauración de foco.

---

## Track 3 — Una sola capa (Q6), una acción manda (Q3), cero rojo benigno (Q4) y accesibilidad

### Una sola capa (Q6)
- [x] **T3.1 · Eliminar `Sheet` sobre `Sheet` al borrar movimiento o cuenta archivada** *(PR #183, abierto hacia `dev`)* — `src/components/Transactions/TransactionForm.tsx`, `src/components/accounts/ArchivedAccounts.tsx`, `src/components/organisms/Sheet.tsx`.
  - **Resuelto:** Eliminado `<ConfirmDialog>` de `TransactionForm` y `ArchivedCardsSheet`; confirmación inline dentro de la misma hoja (`role="group"`, `Cancelar` + `Eliminar` en `variant="danger"`), botón de eliminar movimiento separado debajo del CTA Guardar con foco en `Cancelar` y `scrollIntoView({ block: 'end' })` en móvil 390 px, `aria-label` opcional y control por conteo `openSheets` en `Sheet.tsx`.

### Cero rojo benigno (Q4)
- [x] **T3.2 · Quitar rojo/destructivo de `"Cerrar sesión"`** *(PR #183, abierto hacia `dev`)* — `src/components/settings/PreferencesSection.tsx`, `src/components/organisms/Sidebar.tsx`, `src/components/organisms/MobileNavDrawer.tsx`.
  - **Resuelto:** Retirados `variant="danger"`, `text-debit` y `hover:text-debit` de `"Cerrar sesión"` en los 3 lugares (tinta neutra `--ink` / `--ink-2`).

### Una sola acción manda (Q3) y ruido repetido (Q8)
- [x] **T3.3 · Degradar a tinta o consolidar enlaces `--action` repetidos/competidores** *(PR #183, abierto hacia `dev`)* — `src/app/(dashboard)/dashboard/page.tsx`, `src/components/Transactions/InboxSheet.tsx`, `src/components/accounts/NextPaymentBlock.tsx`, `src/components/accounts/AccountInsightSection.tsx`, `src/components/Transactions/TransactionForm.tsx`, `src/components/organisms/MoveRow.tsx`, `src/components/organisms/TransactionTable.tsx`, `src/components/Transactions/ReviewQueue.tsx`, `src/components/Transactions/ClientTransactionTable.tsx`.
  - **Resuelto:** Degradados a `--ink-2` subrayado (`hover:text-ink`) `"Ver todo"`, `"Anotar"` (`InboxSheet` y `NextPaymentBlock`), `"Registrar corte"`, `"Revisar"`, `"Abrir buzón →"`, `"Desglosar recibo"` y `"Editar"`; aviso pasivo del desglose neutro (`bg-surface-sunk border-line text-ink-2`); `"Editar"` en filas desglosadas conectado con `forceEditMode: true` directo a `#tx-form`; CTA del estado vacío en `ClientTransactionTable` visible también en móvil `390 px`.

### Accesibilidad de navegación, tarjetas y controles
- [x] **T3.4 · `CardStack` con botón enfocable dentro de `aria-hidden="true"`** *(PR #188, abierto hacia `dev`)* — `src/components/organisms/CardStack.tsx`, `src/styles/tokens.css`.
  - **Resuelto:** `tabIndex={0}` removido del contenedor `.y2-stack` y eliminada `.y2-stack:focus-visible .stage`; `onToggleFavorite` pasa solo a la tarjeta activa; `<div onClick>` sustituido por `onPointerUp` en `.stage` sobre `data-card-index`; flechas `<` / `>` preservan teclado con foco en `--ink`.

- [x] **T3.5 · `MobileNavDrawer` sin focus-trap, sin `NavCount` en tablet `md` y con caja anidada** *(PR #188, abierto hacia `dev`)* — `src/components/organisms/MobileNavDrawer.tsx`, `src/components/templates/DashboardShell.tsx`, `src/lib/focus-trap.ts`.
  - **Resuelto:** Trap `Tab`/`Shift+Tab` reutilizable; `NavCount` en items del drawer y disparador tablet; pie de perfil aplanado con filete `1px` `--line`; botón menú en `/settings` dentro del flujo de `<main>` (`absolute top-4 left-6`) para acompañar el scroll.

- [x] **T3.6 · `DatePicker`, `TagInput` y `SearchSelect` (teclado, contraste, búsqueda y cierre móvil)** *(PR #188, abierto hacia `dev`)* — `src/components/molecules/DatePicker.tsx`, `TagInput.tsx`, `SearchSelect.tsx`, `es.json`/`en.json`.
  - **Resuelto:** `DatePicker` con `text-ink-2` en etiqueta vacía, `resolvePopoverAlign` y `max-w-[calc(100vw-2rem)]` en `390px`, navegación de teclado en grilla y retorno de foco; `TagInput` con normalización NFD, `aria-multiselectable="true"` / `aria-selected={false}`, botón `ChevronUp` de cierre móvil y cierre exterior `pointerdown` + `onBlur`; `SearchSelect` con `common.selectOption`, texto `--action` al seleccionar y cierre por `pointerdown`.

---

## Track 4 — Honestidad de datos (Q10), Onboarding con `YCard` y paridad bimoneda/móvil

### Onboarding y experiencia inicial
- [ ] **T4.1 · `OnboardingForm` genérico, sin `YCard` y con contradicción Paso 3 vs Paso 4** — `src/components/dashboard/OnboardingForm.tsx:82-325` y `src/app/(auth)/onboarding/page.tsx:24-47`.
  - **Observado:**
    - Al crear la primera cuenta (Paso 3) es una caja de formulario estándar con `<select>` HTML nativos (`L196`, `L280`) y ninguna `YCard`.
    - Paso 3 pide `Saldo inicial` en `DOP` bajo botón `"Guardar cuenta"`, pero solo avanza a Paso 4 donde cambia `Moneda principal`, alterando retroactivamente la moneda capturada.
    - Usuarios que entran en `initialStep = 3` ven `"Paso 3 de 4"` y pueden pulsar `Atrás` hacia Paso 2 y Paso 1 que ya completaron.
  - **Viola:** Q1, Q2, Q7, Q12 y Prioridad #2.
  - **Dirección:** Preguntar moneda antes (o junto a la tarjeta) mostrando `YCard` en vivo al configurar la primera cuenta, sustituir `<select>` nativos por `SearchSelect` / `Segmented`, y bloquear retroceso a pasos ya resueltos según punto de entrada.

### Honestidad numérica y reglas en Postgres
- [ ] **T4.2 · `ClientTransactionTable`: total parcial presentado como global, transferencias engañosas e i18n** — `src/components/Transactions/ClientTransactionTable.tsx:50-53,81,96,143-146,231,268-305,349-369` y `src/components/Transactions/TransactionFilterBar.tsx:57-85` (`FilterBar.tsx:73-76,123-166`).
  - **Observado:**
    - Muestra `${totalItems} movimientos` (global) junto a la suma de monedas calculada solo sobre `transactions` (1 página), sin aclarar en pantalla que es el subtotal visible (además `movimiento(s)` está hardcodeado sin i18n).
    - En `/transactions` global (sin `?accountId`), `activeAccountId` cae a `preferredAccountId || accounts[0]?.id`, pintando transferencias de esa cuenta en verde `+` o `−` sin decirlo en la pantalla.
    - En sumas mixtas (`entry.net !== 0 ? net : transfer`), oculta por completo las transferencias aunque formen parte del conteo.
    - Al entrar con `?tagId=...`, `FilterBar` (`ledger`) no cuenta `tagId` en el badge de filtros activos ni muestra etiqueta visible.
  - **Viola:** Q10 (Datos honestos), Q7 y Prioridad #1.
  - **Dirección:** Mostrar conteo/alcance explícito (página vs total o total agregado desde RPC/backend), mostrar transferencias globales neutras o indicar la cuenta de perspectiva si aplica, no ocultar el subtotal de transferencias en sumas mixtas y reflejar `tagId` activo en `FilterBar`.

- [ ] **T4.3 · Ajustes → Moneda (`PreferencesSection`): aritmética en TS sin `include_in_net_worth` ni `"≈"`** — `src/components/settings/PreferencesSection.tsx:153-185,372-388,449-456`.
  - **Observado:** Calcula `"Patrimonio combinado en Inicio"` en TypeScript filtrando `type !== 'credit_card'` pero sin excluir `include_in_net_worth === false` (divergiendo de `src/lib/currency-totals.ts:69,78`) y sin `"≈"` al convertir con `preferredRate.rate`. Además, Metas (`L510-521`) usa `<TextInput type="number">` en vez de `AmountInput` y repite `.health-card-ink` en dos secciones sin progreso real.
  - **Viola:** Q10, Q7, SKILL §6 (`"≈"`) y AGENTS §5.
  - **Dirección:** Alinear el cálculo con la regla real de patrimonio neto y prefijar `"≈"` cuando exista tasa aplicada; usar `AmountInput` en Metas.

- [ ] **T4.4 · Errores silenciosos (ceros falsos), `"≈"` ausente y paridad de Inicio en móvil 390 px** — `src/components/dashboard/NetWorth/HeroBalance.tsx:43-45,139,197-224`, `src/app/(dashboard)/dashboard/page.tsx:38,44`, `src/components/dashboard/MonthlyCategoryBreakdown.tsx:20-38,60-89`, `src/lib/spending.ts:69,82-96`, `src/components/accounts/AccountInsightSection.tsx:39-82,341-348`, `src/components/settings/BankEmailsTabPanel.tsx:22,38,79-92`, `src/components/Transactions/TransactionModalWrapper.tsx:50-95`.
  - **Observado:**
    - `HeroBalance`, `MonthlyCategoryBreakdown`, `AccountInsightSection` y `BankEmailsTabPanel` ignoran `isError`/`refetch`, mostrando `DOP 0.00`, `"Sin gastos este mes"`, `"Al día"` o espacio vacío en lugar de frase + `"Reintentar"`.
    - `TransactionModalWrapper` convierte un error al cargar `getTransactionById` en formulario `"Nuevo movimiento"` vacío (`L59-95`).
    - `HeroBalance` `"Este mes"` convierte monedas sin `"≈"` y `MonthlyCategoryBreakdown` descarta en silencio la otra moneda sin tasa o no marca `"≈"` al convertir.
    - En móvil (`< md`, 390 px), Inicio oculta `"Este mes"` + `AchievementBadge`, el selector `DOP`/`USD` y `MonthlyCategoryBreakdown`, dejando sin responder *"¿cómo estoy este mes?"*. Además en `md+`, `HeroBalance` pone dos conteos de cuentas compitiendo en tamaño `title` con `"Este mes"`.
  - **Viola:** Q10, Q11, SKILL §1 y §5.7 (estados explícitos).
  - **Dirección:** Añadir estados de error + `"Reintentar"` en todas esas consultas, anteponer `"≈"` / indicar moneda omitida sin tasa, y exponer un resumen mensual claro + cambio de moneda también en 390 px.

### Tarjetas bimoneda y honestidad en cuentas/formularios
- [ ] **T4.5 · Soporte bimoneda incompleto en `SettingsHero`, `AccountFormWrapper` y barra de `AccountCarousel`** — `src/components/settings/SettingsHero.tsx:66-67,178,210-308`, `src/components/accounts/AccountFormWrapper.tsx:160,368-385`, `src/components/accounts/AccountCarousel.tsx:136,276`.
  - **Observado:** `SettingsHero` no filtra con `visibleCards(accounts)` (muestra la subcuenta USD como cuenta extra en `"X activas"` y en el selector de cuenta principal, renderizado como `listbox` de filas de texto sin teclado) ni pasa `creditFace` a `YCard`; `AccountFormWrapper` tampoco pasa `creditFace` a la preview; `AccountCarousel` llama `computeAccountBarModel` sin el 3er argumento `summaries.get(activeAccount.id)`, omitiendo la deuda USD en Inicio.
  - **Viola:** Q1, Q7, Q10 y Decisiones 2026-11-28 / 2026-11-29.
  - **Dirección:** Pasar `visibleCards` y `creditFace`/`summaries` de forma uniforme en las tres vistas y alinear el selector de cuenta principal en `SettingsHero` (identidad de tarjeta + teclado / `Sheet`).

- [ ] **T4.6 · Acabados con desbloqueos ficticios, inconsistencias de tarjeta sin límite y `CardStatementSheet` apilado** — `src/components/accounts/AccountFormWrapper.tsx:323,354-364,390-415,475,618-644,826-908`, `src/components/accounts/AccountInsightSection.tsx:57,125,177-257,262,288-339`, `src/components/accounts/CardStatementSheet.tsx:85,101-125`, `src/components/accounts/NextPaymentBlock.tsx:115`, `src/components/accounts/CardPaymentSheet.tsx:139-144`, `src/components/accounts/CardDigitsField.tsx:89-96`.
  - **Observado:**
    - `AccountFormWrapper`: muestra `"Vista previa · al registrarte 30 días"` (`Metálico`) en `text-pending` y `"al cumplir 1 presupuesto"` (`Holográfico`), pero no hay bloqueo ni logro real y ambos se guardan; copy `"ideal para copiar tu tarjeta física"` y `"Pasa el cursor..."` (solo desktop); reimplementa `tablist`/`Segmented` y envuelve 2 de 3 switches en cajas; usa `hexToWash(..., 0.14)` fijo y asterisco manual en `"Límite de crédito *"`.
    - `AccountInsightSection`: en `md+` compiten dos `<Money size="l">` (`Entradas` y `Salidas`) mientras móvil omite `<AchievementBadge>`; tarjeta sin límite muestra arriba flujo corriente y abajo `NextPaymentBlock`; rama `metrics.showCutoffAlert` vive en código inalcanzable; `CardStatementSheet` apila monedas en columna única en vez de columnas fijas DOP/USD y falla copy si `last_cutoff` es `null`; `CardDigitsField` borra dígitos sin toast `"Deshacer"`.
  - **Viola:** Q2, Q5, Q7, Q10, Q11, SKILL §5.2/§5.4/§5.6.
  - **Dirección:** Decir la verdad hoy (acabados disponibles sin requisitos ficticios), alinear columnas fijas DOP/USD en corte, unificar switches/tabs/segmented y añadir `"Deshacer"` en `CardDigitsField`.

### Pulido del Buzón (`InboxSheet` y tarjetas de recibo)
- [ ] **T4.7 · Jerarquía de monto, historia coherente en transferencias y ventana de `"Deshacer"`** — `src/components/Transactions/InboxSheet.tsx:221-257,420-428,511-518,586,602,641-649,737-741`, `src/components/Transactions/OwnAccountCard.tsx:72-124`, `src/components/Transactions/OwnTransferCard.tsx:60-70`, `src/components/Transactions/TransferDestinationCard.tsx:85-154`, `src/components/Transactions/TransferReceiptFrame.tsx:9-10,56-80`, `src/components/Transactions/InboundEmailView.tsx:109-123`.
  - **Observado:**
    - Los 4 tipos de recibo pintan el monto protagonista de 40 px en `tone="muted"` (`text-ink-2`), menos contrastado que el comercio/título `text-ink`.
    - En `TransferDestinationCard` (`L93-106`), al cambiar de cuenta en el `SearchSelect`, el encabezado dice `Scotia → Popular?` mientras la pregunta vuelve a `"¿A dónde fue esta transferencia desde Scotia?"` y el botón sigue genérico (`"A mi cuenta"`). En `OwnAccountCard` (`askSource === false`) no se ve la cuenta origen.
    - En `InboxSheet`, `flushPendingDismissals()` confirma en BD antes de que venza el toast `"Deshacer"` si el usuario abre un movimiento enseguida; el pie `"Desliza..."` aparece también cuando la tarjeta superior no es deslizable o cuando `allowManual === false`; y al abrir `InboundEmailView` el título `Buzón` + subtítulo sigue visible encima de `← Buzón`.
    - Botones del paginador en `TransferReceiptFrame` miden `24×24px` (`h-6 w-6`) y ocultan la etiqueta de tipo de recibo cuando `total > 1`; botones secundarios de rechazo no muestran estado de carga; `PlainNoteRow` formatea dinero manualmente con `toLocaleString`.
  - **Viola:** Q5, Q7, Q11, Principio #2 y #7.
  - **Dirección:** Usar tono primario en la cifra protagonista, alinear encabezado/pregunta/botón con la cuenta elegida, sincronizar `flushPendingDismissals` cerrando el toast correspondiente, ampliar hitbox móvil en paginador y ajustar contexto de cabecera en vista de correo.

### Limpieza v1, i18n, iconos y detalles menores
- [ ] **T4.8 · Borrar código muerto v1 y limpiar residuos menores** — `src/components/dashboard/NetWorth/WeeklyActivityChart.tsx:1-143`, `src/lib/utils.tsx:53-143`, `src/components/templates/DashboardShell.tsx:76-77,206-222,292,384-409`, `src/components/accounts/AccountCarousel.tsx:452-468,516-518`, `src/app/(dashboard)/settings/page.tsx:13-18`, `src/components/settings/PreferencesSection.tsx:686-699`.
  - **Observado:**
    - `WeeklyActivityChart.tsx` no tiene ningún import en todo `src/`, suma DOP y USD 1:1 sin tasa, formatea con `toFixed(2)` y hardcodea `'Lun'..'Dom'`.
    - `src/lib/utils.tsx` usa `strokeWidth={2.5}` (la guía exige `2`) y conserva `getTransactionStyles` v1 + comentario `"// 💡 NUEVO: ... nodos"`.
    - `DashboardShell` aplica `capitalize` a la fecha (`"Miércoles, 2 De Diciembre"`), encadena 3 puntos medios `·` seguidos en el footer, pasa props muertos (`user`, `theme`, `onToggleTheme`) a `Sidebar` y oculta `"Instalar app"` PWA en móvil (`hidden md:flex`).
    - Abuso de `·` + strings hardcodeados sin i18n en `AccountCarousel` (`"Usado"`, `"· Límite"`, `"· Corta el"`), `FilterBar`/`es.json` (`"Filtros · {count}"`), `ClientTransactionTable` (`movimientos`), `MoveRow` (`'Ítem'`), `YCard` (`'Institución'`) y `CategoryChip` (`aria-label` español + `h-4 w-4`). Enlace AGPL §13 aparece duplicado en Ajustes → Perfil en móvil.
    - Detalles menores: `Tabs` usa gradiente `from-canvas` sobre `surface-raised`; `BudgetBar` acopla namespace `prefs.appearance` y barra pasiva `bg-action`; `BottomNav` `+` con `rounded-tile` sobre `IconButton` sin `safe-area-inset-bottom`; `YMark lockup` `tone="current"` fuerza `text-ink` en `"Bank"`; `Toast` botones sin `cursor-pointer`/`focus-visible`; `BankEmailsTabPanel` estado `"Copiada"` permanente y error de portapapeles silencioso; `SettingsHero` strip de 3 métricas apretado a 390 px.
  - **Viola:** Anti-patrones #9 y #14, AGENTS §9, `sistema-visual.md`, Q8, Q11.

---

## Baseline verificado en verde (proteger en futuros cambios)

- **Escala de formas y sombras:** cero `rounded-full`, `animate-spin/ping/pulse/bounce`, `Loader2`, `border-l-4`, `text-[Npx]`, `rounded-[Npx]` ni `z-[N]` en toda la app autenticada (`atoms/`, `molecules/`, `organisms/`, `Transactions/`, `accounts/`, `settings/`).
- **Dinero en movimientos (`Money`, `money-format.ts`, `MoveRow`):** moneda primero (`DOP 48,250.00`), `tabular-nums`, signo menos Unicode (`−`), gastos normales en `--ink` y nunca en rojo.
- **Patrones propios logrados (movimiento y no-movimiento característicos de YBank):**
  - **Rasgos no de movimiento a proteger:** base plana hueso/tinta separada por filetes `1px` (`--line`), escala estricta de radios (`4/6/8/10/14/16`), las 5 capas de `YCard` (base plana/degradado/materia con bisel, color propio, formas `curve`/`waves`/etc., acabados `mate`/`metal`/`holo`), tinte de la tarjeta activa (`hexToWash`), `--lime` exclusivo para logros, y arquetipos físicos por objeto (pila de recibos vs. notas full-bleed).
  - **Movimiento con causa:** `LiquidCard` + `card-liquid.ts` (PR #158: la tarjeta se llena/vacía con su color en agua, tinta o miel al reactivar, crear o deshacer; nunca en pestañas ni cargas), `PageTransition`, `SharedCard`, `CardInspectOverlay`, `ChangedValue`, filas `y2-row-*` y pulsación `97%`.
  - `src/app/(dashboard)/error.tsx`: directo sobre `--canvas`, sin caja, 1 CTA primario y enlace en tinta secundaria.
  - `ArchivedAccounts` (salvo el `ConfirmDialog` sobre `Sheet`): tarjetas reales dormidas que se llenan como líquido al reactivar y se vacían con `"Deshacer"`.
  - `CardPaymentSheet`: un solo CTA `"Pagar"` abriendo en `"Al corte"`, tasa editable y DGII desde Postgres.
  - `InboundEmailView` y descarte reversible en `InboxSheet`: navegación en la misma capa con `← Buzón`, correo plano seguro y `"Deshacer"` sin modales rojos innecesarios.
  - Cabecera móvil de Inicio (`DashboardShell.tsx`) con `YMark` en `brote` alineada con la decisión `2026-12-01` y enlace AGPL §13 presente en escritorio y móvil.
