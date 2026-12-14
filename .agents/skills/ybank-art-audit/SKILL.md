---
name: ybank-art-audit
description: Auditoría de dirección de arte y backlog priorizado de remediación visual para YBank 2.0 ("Control con juego"). Úsala cuando el dueño pida retomar un bloque de la auditoría de UI, corregir componentes que no parecen de YBank (contraste oscuro, plantillas SaaS, honestidad de datos, capas apiladas) o ejecutar una nueva auditoría de dirección de arte sobre la app.
---

# YBank 2.0 — Auditoría de Dirección de Arte y Remediación UI

Este skill conserva el resultado verificado de la auditoría completa de UI/UX bajo el rol de Director de Arte y organiza su corrección en PRs pequeños y verificables.

---

## 1. Fuente de verdad y relación con `ybank-design`

- **Regla rectora:** [`ybank-design`](../ybank-design/SKILL.md) (meta de la app, prioridades, proceso BDD, **Examen de director de arte de 12 preguntas**, movimiento y anti-patrones).
- **Sistema visual y tokens:** [sistema-visual.md](../ybank-design/references/sistema-visual.md) y `src/styles/tokens.css`.
- **Decisiones del dueño:** [decisiones.md](../ybank-design/references/decisiones.md).
- Si algo de este backlog choca con `ybank-design` o con una instrucción puntual del dueño, **manda `ybank-design` / el dueño**.

---

## 2. Estado base de la auditoría

- **Auditoría visual más reciente:** `2026-12-07` sobre `dev` (`2f40dc5`, con PRs #188–#193 integrados), verificada con **15 capturas reales** (escritorio claro, móvil `390 px` claro y oscuro, `0` errores de consola y `0 px` de desborde horizontal) + barrido estático de tokens y anti-patrones: [references/hallazgos-2026-12-07.md](./references/hallazgos-2026-12-07.md).
- **Auditoría inicial (histórico Tracks 1–3):** `2026-12-02` ([references/hallazgos-2026-12-02.md](./references/hallazgos-2026-12-02.md)), conservada como referencia de los tracks ya fusionados (`WeeklyActivityChart.tsx` ya fue eliminado en `dev`).
- **Estado de verificación del inventario:**
  - ✅ **Verificado visualmente (2026-12-07):** Portada, Acceso, Onboarding, Inicio, Cuentas, Editar cuenta, Importar estado, Movimientos, Buzón, Nuevo movimiento y Ajustes en escritorio y móvil `390 px`.
  - ✅ **Verificado estáticamente (`src/app`, `src/components`):** `rounded-full` (`0`), `backdrop-blur` (`0`), `animate-spin/ping/pulse/bounce` (`0`), `Loader2` (`0`), `border-l-4` (`0`), `uppercase/tracking` (`0`), `shadow-md/xl` (`0`), `text-[Npx]` (`0`); quedan `2` `<select>` nativos (`OnboardingForm`), `7` `text-ink-3` y `20` `·`.

---

## 3. Hoja de ruta de remediación (4 tracks / PRs pequeños)

### Track 1 — Sistema visual, contraste AA y honestidad de `HealthMeter` *(PR #160 + borrador PR #161)*
- [x] Corregir contraste AA en oscuro de `Button` (`variant="danger"`), `NavCount` (`bg-pending text-white`), `InboxTriggerButton` (`bg-pending text-white`) y `Switch` apagado (`bg-surface` sobre `bg-surface-sunk`) *(PR #161)*.
- [x] Rediseñar `Toast` en oscuro sobre `--surface-raised` (`#202024`) + `--line-strong` (sin destello blanco, sin `richColors` verde oscuro ni iconos ilegibles en hueso) y retirar la barra lateral de 6px en `--lime` e iconos `--lime` de los `toast.success` cotidianos *(PR #161)*.
- [x] Reemplazar `LeafWave` dentro de `Button loading` por el líquido real de `card-liquid.ts` meciéndose suavemente en la base del botón sin aparentar avance ni dibujar una cajita gris `bg-surface-sunk` *(PR #160: `BusyLiquid`)*.
- [x] Redefinir tokens semánticos dentro de `.health-card-ink` para modo claro y adaptar su `<Skeleton>` de carga sobre fondo tinta *(PR #161)*.
- [x] Eliminar la nota inventada `"100 / 100"` en `HealthMeter` cuando no hay tarjetas (`!hasCards`), sin límite (`totalLimit <= 0`) o ante error; agregar botón `"Reintentar"` cuando falte tasa *(PR #161)*.
- [x] Corregir `YCard`: quitar `uppercase tracking-wider`, evitar texto duplicado cuando no hay banco, añadir `viewBox` al SVG `waves` y ajustar hover de favorito sobre tarjetas oscuras *(PR #161)*.
- [x] Alinear `Segmented` (invertidos `.small` vs `.label` en `sm`/`md` en PR #161; retirada `.y2-seg-wave` azul decorativa en PR #160), unificar `AmountInput` `size="md"` a `h-10` (PR #161) y limpiar `--duration-enter` inexistente en `.y2-tab-panel` (PR #161).

### Track 2 — Reescribir piezas que parecen plantilla SaaS
- [x] Portada (`LandingTemplate`, `LandingHero`, `LandingCardDesigner`): quitar `backdrop-blur` del header, eliminar círculos `rounded-full` en features y swatches, quitar etiquetas `"Ejemplo"` y `"Próximamente"`, corregir el recorte lateral de `CardStack` en `LandingHero` para igualar `AccountCarousel` (`lg:col-span-7` + `cardWidth={310}` en escritorio y `-mx-5` en móvil), reemplazar `bg-black/*` y `border-white/10` por `.ink-band` / tokens, usar `--action` en el CTA principal y rediseñar `"Lo que ya hace"` (comprobante real DGII/correo + índice `01–04`) + `"Por qué puedes confiar"` (titular protagonista + grilla `2×2` en móvil y CTA ancho completo) *(PR #164 + PR #170 + PR #172)*.
- [x] Acceso (`AuthShell`, `sign-in`, `sign-up`): reemplazar `bankName="YBank Personal"` por `"Tu banco"` sin etiqueta extra `"Ejemplo"`, dar identidad YBank en móvil/tablet (`< lg`), desacoplar errores globales del campo contraseña (`role="alert"` sin toast duplicado) e igualar mostrar/ocultar contraseña y placeholders en registro *(PR #164 + PR #170)*.
- [x] Buscador (`CommandPalette`): cuentas con seña plana de color (sin sobrecargar con tarjetas dibujadas en listas), sin `"Filtrar"` azul repetido, fechas cortas localizadas (`shortDate`), `<kbd>` y roles ARIA `combobox`/`listbox`/`option` *(PR #162, fusionado en `dev`)*.
- [x] Detalle y desglose (`TransactionDetailView`, `ExpenseSplitSection`, `SplitRow`): comprobante plano sin cajita centrada ni card-dentro-de-card, fecha + etiquetas + mini-tarjeta real + traspasos y subtransacciones DGII, sin triple caja anidada en `ExpenseSplitSection`, `--pending` al faltar ítems y `X` neutro en `SplitRow` *(PR #162, fusionado en `dev`)*.
- [x] Apariencia (`AppearanceTabPanel`, `HomePreviewSkeleton`): quitar `<Skeleton>` con shimmer infinito y chip decorativo `bg-lime`, reemplazar la grilla técnica de códigos HEX crudos y exponer un `Segmented` claro de Claro / Oscuro / Automático sin duplicar el botón de tema *(PR #181)*.
- [x] Tour guiado (`AppTour`): quitar halo translúcido (`ring-4 ring-action/15`), dejar foco 100 % nítido sin borrosidad ni velo sobre el recorte (`border-2 border-action`), usar `bg-surface-raised`, dar identidad YBank y añadir manejo + trap de foco en su `dialog` *(PR #181)*.

### Track 3 — Una sola capa (Q6), una acción manda (Q3), cero rojo benigno (Q4) y accesibilidad
- [x] Eliminar `Sheet` sobre `Sheet` (`ConfirmDialog` dentro de `Sheet`) al borrar movimientos en `TransactionForm` (`TransactionModalWrapper`) y cuentas archivadas en `ArchivedAccounts`, resolviendo la confirmación dentro de la misma superficie (`Cancelar` / `Eliminar` inline en pie) *(PR #183)*.
- [x] Quitar estilo rojo/destructivo (`variant="danger"`, `text-debit`, `hover:text-debit`) de `"Cerrar sesión"` (`PreferencesSection`, `Sidebar`, `MobileNavDrawer`) *(eliminación de líneas de borrador en `SplitRow` ya corregida en PR #162)* *(PR #183)*.
- [x] Degradar a tinta secundaria (`text-ink-2`) o consolidar enlaces `--action` repetidos que compiten con el CTA primario: `"Ver todo"` (`dashboard/page.tsx`), `"Anotar"` en cada fila (`InboxSheet` → `PlainNoteRow`), `"Anotar"` / `"Registrar corte"` / `"Revisar"` (`NextPaymentBlock`, `AccountInsightSection`), `"Desglosar recibo"` y aviso pasivo azul (`TransactionForm`), `"Abrir buzón →"` (`ReviewQueue`), `"Editar"` directo (`MoveRow` → `#tx-form`) y CTA vacío visible en móvil (`ClientTransactionTable`) *(PR #183)*.
- [x] Corregir `CardStack`: no dejar `<IconButton>` enfocable dentro de `aria-hidden="true"` en tarjetas inactivas, evitar `<div onClick>` sin control semántico y eliminar el borde azul alrededor del `.stage` al navegar con teclado *(PR #188)*.
- [x] Corregir `MobileNavDrawer`: añadir focus-trap al diálogo, mostrar `NavCount` en navegación tablet (`md`), quitar caja anidada del pie de perfil y poner el botón menú de `/settings` en flujo *(PR #188)*.
- [x] Mejorar `DatePicker` (contraste `ink-2` en etiqueta, navegación por teclado en grilla y colisión derecha en 390 px), `TagInput` (búsqueda sin acentos NFD, `aria-selected`, cierre móvil con chevron + `pointerdown` exterior) y `SearchSelect` (placeholder i18n, `text-action` en seleccionado y cierre por `pointerdown`) *(PR #188)*.

### Track 4 — Rediseño anti-AI-UI, honestidad de datos y paridad móvil (`hallazgos-2026-12-07.md`)
- [ ] **Bloque 4A — Inicio (`/dashboard`):** eliminar grilla Bento de 4 cajas, el trío de KPIs en `Tienes en total` y filtros clonados en `Actividad reciente`; pasar `summaries` a `AccountCarousel` para corregir `28% vs 16%`, quitar `· Límite` roto en `390 px`, mostrar resumen mensual y `DOP`/`USD` en móvil y agregar estados de error + `"Reintentar"`.
- [ ] **Bloque 4B — Movimientos (`/transactions`) y Buzón (`InboxSheet`):** unificar las filas de Movimientos en libro plano continuo sin cajitas grises repetidas por icono ni cajas por fecha, corregir conteo global vs página / traspasos neutros / `?tagId`; ajustar alto de `InboxSheet` móvil (quitar vacío del 55 %), subir monto protagonista a `--ink`, agrandar paginador `< >`, alinear textos de transferencia y proteger `"Deshacer"` al cerrar.
- [ ] **Bloque 4C — Onboarding, Cuentas y Ajustes:** rediseñar `OnboardingForm` con `YCard` viva (sin `<select>` nativos ni secuencia contradictoria Paso 3 → Paso 4); corregir vista bimoneda en `AccountFormWrapper` preview (`DOP 101,029.50` vs `86171.1`), `SettingsHero` (`5 activas` vs 4 tarjetas y preview bimoneda) y `PreferencesSection` (`≈`, `include_in_net_worth`, `AmountInput`); quitar desbloqueos ficticios de acabados, ensanchar/aclarar selector de cuenta en `/accounts/import` y unificar columnas fijas DOP/USD en `CardStatementSheet`.
- [ ] **Bloque 4D — Pulido editorial y tokens:** corregir `"De"` capitalizado en fecha de cabecera, limpiar asteriscos rojos `*` en formularios (`Field`), reducir `·` encadenados en pie global y subtítulos (`DashboardShell`, `AccountInsightSection`, `AccountCarousel`), revisar `text-ink-3` y cerrar visibilidad móvil de `"Instalar app"` / enlace AGPL único.

### Pendientes nuevos solicitados por el dueño
- [ ] **Gestión de etiquetas y categorías personales:** formulario o página (ej. desde Ajustes) para que cada usuario pueda ver, crear, renombrar, personalizar y eliminar sus etiquetas (tags) y categorías personales.

---

## 4. Protocolo para ejecutar un track

Al retomar cualquiera de los 4 tracks, seguir sin atajos el proceso de `ybank-design`:

1. **Rama y worktree aislados** desde `origin/dev`: `git worktree add ../ybank-v2-<track> -b <rama> origin/dev`.
1. **Lectura exacta:** leer en [references/hallazgos-2026-12-07.md](./references/hallazgos-2026-12-07.md) los ítems del bloque y abrir solo los archivos implicados.
2. **Análisis desde el rol + Maqueta fiel verificada + Examen #1:** siguiendo `ybank-design` (§4), responder las 8 preguntas del **Análisis desde el rol**, construir una **maqueta HTML interactiva fiel** y verificarla en escritorio claro, `390 px` y oscuro con las 12 preguntas del **Examen de director de arte** *antes* de enseñársela al dueño.
3. **Escenarios BDD + autorización:** escribir los escenarios (incluyendo vacío, error, móvil 390 px, oscuro y *"cuándo NO debe animarse"*) y esperar autorización explícita del dueño antes de crear el worktree o escribir código.
4. **TDD + implementación:** lógica pura en `src/lib/*.ts` con Vitest primero, luego UI, luego Playwright E2E verificando estado real (y en BD si toca datos).
5. **Capturas + Examen #2 + PR pequeño:** correr `E2E_EVIDENCE=1`, revisar capturas en **escritorio claro, móvil 390 px y oscuro**, pasar por segunda vez el **Examen de director de arte** sobre las capturas reales, incluir el resumen del Análisis desde el rol y las 12 respuestas del examen en el PR hacia `dev`, y marcar `[x]` los ítems completados en `references/hallazgos-2026-12-07.md`.

---

## 5. Cómo re-auditar la app

Cuando se agreguen varias pantallas o se cierre un ciclo de PRs, repetir la auditoría en dos pasos:

1. **Barrido estático rápido (PowerShell sobre `src/app` y `src/components`):**
   - Buscar anti-patrones: `rounded-full`, `backdrop-blur`, `shadow-(sm|md|lg|xl|2xl|inner)`, `animate-(spin|ping|pulse|bounce)`, `Loader2|LoaderCircle`, `border-[lrtb]-[248]`, `\buppercase\b|tracking-widest|tracking-wider`, `text-\[\d+px\]`, `rounded-\[`, `z-\[\d+\]`, `text-ink-3|var\(--ink-3\)`, `bg-lime|var\(--lime\)`, `tone="danger"|variant="danger"|text-debit`, HEX crudos fuera de `tokens.css` y `y-card.ts`.
   - Verificar contrastes en claro, oscuro y superficies fijas (`.health-card-ink`, `.toast-ybank`).
2. **Auditoría por dominios frente al Examen Q1–Q12:**
   - **Primitivas y organismos:** `src/styles/tokens.css`, `atoms/`, `molecules/`, `organisms/`.
   - **Portada, Auth y Dashboard:** `(auth)/`, `templates/`, `dashboard/`.
   - **Cuentas y Ajustes:** `accounts/`, `settings/`.
   - **Movimientos y Buzón:** `transactions/`, `Transactions/`.
   - Contrastar cada pantalla con `ybank-design/SKILL.md`, actualizar `references/hallazgos-2026-12-07.md` (o crear un nuevo `references/hallazgos-YYYY-MM-DD.md`) y reportar con `file://`, diferenciando `✅` verificado de `❓` no verificado.
