# Sistema visual de YBank

Fuente única: `src/styles/tokens.css` (mapeado a Tailwind 4 en `src/app/globals.css`). Si un valor
de aquí y el de `tokens.css` difieren, **manda `tokens.css`** y hay que corregir este archivo.
Claro y oscuro: `[data-theme="dark"]` / `.dark` redefinen los mismos tokens.

## Color

| Token | Claro | Uso |
|---|---|---|
| `--canvas` | `#f4f3ef` (hueso) | Fondo de pantalla |
| `--surface` / `--surface-raised` | `#ffffff` | Paneles, listas, inputs / hojas y menús |
| `--surface-sunk` | `#eae8e2` | Pistas de `Segmented`, zonas hundidas |
| `--ink` / `--ink-2` / `--ink-3` | `#0e0e10` / `#5c5b57` / `#6b6a65` | Texto principal / secundario / placeholders (nunca texto legible) |
| `--line` / `--line-strong` | tinta al 10 % / 18 % | Filetes de 1px, bordes de controles |
| `--action` | `#1f4bff` | **Una** acción primaria por vista, enlaces, selección |
| `--lime` | `#c6f432` | **Solo logros** (`AchievementBadge`, meta cumplida). Nunca botón ni fondo |
| `--credit` | `#067647` | Ingresos, "al día" |
| `--debit` | `#b42318` | Errores, rechazos, sobregiros (no gastos normales) |
| `--pending` | `#b54708` | Atención: vence pronto (≤5 días), pendiente |

Paleta de tarjeta `--card-*` (ultramar, tinta, coral, lima, menta, marino, vino, rosa, hueso,
turquesa, uva, oro): solo para tarjetas. El texto sobre la tarjeta es blanco o tinta:
gana el que mejor contraste WCAG tiene en toda la parte con texto, degradado incluido (`getCardSurfaceTone`). La sección de la tarjeta activa se tiñe con su color al 12 % (`hexToWash`).

## Tipografía

Fuentes **autoalojadas** con `next/font/local` (`src/app/fonts/`, licencias OFL junto a los
archivos), porque con `next/font/google` los builds fallaban sin red.

- **Bricolage Grotesque** (`--font-display`): títulos y cifras. Clases `money-xl`, `display`, `money-l`, `money-card`, `title-l`, `title`, `title-s`.
- **Inter** (`--font-sans`): interfaz. Clases `body`, `body-strong`, `amount`, `small`, `label`, `caption` (12px, el piso del texto de contenido), `nav` (11px, solo navegación y contadores).
- **JetBrains Mono** (`--font-mono`): números de tarjeta (`card-number`).

Usar siempre estas clases, no tamaños sueltos. Dinero con `Money` / `formatMoney`: moneda primero
(`DOP 48,250.00`), `tabular-nums`, signo menos real (−).

## Forma

- Radios: `chip` 4 · `control` 6 · `tile` 8 · `panel` 10 · `card` 14 (solo la tarjeta ISO 1.586:1) · `sheet` 16.
- Espaciado base 4px. Paneles planos separados por filetes; solo la tarjeta y los overlays tienen sombra (`--shadow-card`, `--shadow-overlay`).
- Iconos: `lucide-react`, trazo 2, 16–22px, inline. Nada de Iconify en código nuevo (falla offline).

## Movimiento (valores vigentes)

| Efecto | Dónde | Valor |
|---|---|---|
| Curva | todo | `--ease-standard: cubic-bezier(0.2, 0.8, 0.2, 1)` |
| Hover / foco · entradas | todo | `--duration-fast` 150ms · `--duration-base` 250ms |
| Cambio de página | `PageTransition` | sale 90ms, entra 210ms (`--page-exit-duration` / `--page-enter-duration`) |
| Filas nuevas por filtro/búsqueda | `TransactionTable` + `list-motion.ts` | `y2-row-enter` 240ms, escalonado 30ms por fila, tope 8 |
| Movimiento recién registrado | fila | `y2-row-highlight` 1400ms |
| Movimiento borrado | fila | `y2-row-collapse` 200ms |
| Pulsar tarjeta | `YCard` | escala 0.97 |
| Inspeccionar tarjeta (móvil) | `card-inspect.ts` | mantener 350ms, tolerancia 6px, inclinación en 140px |
| Cifra que cambió | `ChangedValue` | `y2-value-change` 320ms, solo tras un cambio |
| Tarjeta entre pantallas | `SharedCard` | View Transition con nombre compartido |
| Tarjeta que se llena o se vacía de su color | `LiquidCard` + `card-liquid.ts` | llenar 1.8s, vaciar 0.45–1s; agua, tinta o miel sin repetir. Solo tras reactivar, crear o deshacer |
| Botón que guarda | `Button loading` + `BusyLiquid` | se mece a un tercio de altura, sin subir; aparece a los 200ms |
| Cambio de tema (Apariencia) | `themeLiquidFrames` + View Transition | el tema nuevo sube como tinta, 1.8s; toda la pantalla es una sola imagen mientras tanto |
| Aceptar un recibo del Buzón (aprobado, **sin construir**) | `createLiquidRun('ink', …)` + `liquidClipPath` | la pantalla nueva sube como tinta sobre la de antes, 0.9s, un solo borde |

## Componentes (`src/components/`)

Atomic Design propio, sin librerías de UI pesadas. **Reusar antes de crear.**

- **atoms**: `Button`, `IconButton`, `Money` + `formatMoney`, `ChangedValue`, `Skeleton`, `Switch`, `CategoryChip`, `AchievementBadge`, `Toast`, `YMark`, `BusyLiquid`.
- **molecules**: `Field` + `TextInput`, `AmountInput`, `Segmented` (radiogroup), `SearchSelect` (combobox + listbox), `DatePicker`, `TagInput`, `SplitRow`, `EmptyState`, `BudgetBar`, `Tabs`.
- **organisms**: `Sheet` + `ConfirmDialog` (única superficie overlay), `YCard`, `LiquidCard`, `CardStack`, `SharedCard`, `TransactionTable`, `MoveRow`, `FilterBar`, `HealthMeter`, `Sidebar`, `BottomNav`, `MobileNavDrawer`, `CommandPalette`, `AppTour`.
- **templates**: `DashboardShell`, `PageTransition`, `LandingTemplate` y sus escenas.
- Dominio por pantalla en `src/components/accounts/`, `dashboard/`, `Transactions/` (`InboxSheet`, `InboxTriggerButton`, `ReviewQueue`), `settings/`.

## Patrones de interacción táctil y márgenes

- **Objetos físicos con margen (`CardStack`, pila de recibos):** conservan margen lateral y sombra `--shadow-card`; al arrastrar acompañan con inclinación sutil (`±4°`) dejando asomar el siguiente elemento detrás.
- **Notas y listas planas full-bleed (dentro de `Sheet`):** sin margen lateral ni caja (`-mx-5`, separadas solo por filetes `1px` `--line`) para que el carril de swipe nazca limpio desde ambos bordes físicos (estilo Gmail / Telegram).
- **Bloqueo de eje seguro:** todo gesto horizontal exige `|dx| > |dy| × 1.25` tras `8px` (`detectSwipeAxis`), sin robar el scroll vertical, y ofrece siempre el mismo flujo con botones y teclado (`touch-pan-y` + `prefers-reduced-motion`).
- **Descarte reversible vs confirmación destructiva:** quitar un aviso o recibo del buzón aplica optimismo inmediato con toast **`Deshacer`** (`~2.8s–4s`) que cancela antes de escribir en BD; `ConfirmDialog` (`danger`) se reserva únicamente para acciones irreversibles sobre dinero o datos.

Decisiones de pantalla en funciones puras junto al componente o en `src/lib/` (`account-carousel.ts`,
`credit-card.ts`, `card-payment.ts`, `list-motion.ts`, `card-inspect.ts`, `card-liquid.ts`), con su `*.test.ts`.

## La tarjeta (`YCard`)

Cinco capas independientes: **base** (plana, degradado, materia) · **color** · **forma** (`none`,
`geo`, `dots`, `curve`, `waves`, `lines`, `malla`; intensidad 0–2) · **acabado** (mate,
metal, holo) · **detalles** (nombre, banco, red, últimos 4).

- Tarjeta de crédito: la cara dice **"Disponible ≈"** grande y "Debes DOP · USD" debajo (de `credit_card_summary`). Una tarjeta bimoneda es **una** tarjeta: la parte en USD vive dentro de la principal.
- La forma por defecto depende del tipo de cuenta: ahorro **`curve`**, corriente `lines`, crédito `geo`, efectivo `dots`, inversión `waves`, otra `malla` (`defaultPatternForType`). Vale para la tarjeta sin forma guardada y para la tarjeta nueva en el editor, que sigue al tipo hasta que la persona elige una forma. Sin tipo conocido (la de inicio de sesión), `curve`. El patrón de hojas del logo (`hojas`) está retirado: no va en ninguna tarjeta. Respetar siempre la forma que eligió la persona.
- Nunca copiar el diseño de un banco real.
