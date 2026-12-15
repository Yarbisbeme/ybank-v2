---
name: ybank-pantallas
description: Inventario de pantallas, flujos, hojas y estados de YBank para el rediseño YBank 2.0. Úsala antes de diseñar, maquetar o rehacer una pantalla, al planear los cuadros de móvil, tableta y escritorio en Hueso y Tinta, o para saber qué componente pinta cada parte de la interfaz.
---

# YBank: inventario de pantallas y flujos

Inventario de lo que la app hace hoy, sacado del código de `ybank-v2` (merge del PR #287, 10 de diciembre de 2026, más lo agregado hasta el PR #298: Ideas, Taller y el saldo de hoy del banco). El rediseño YBank 2.0 mantiene o mejora toda esta funcionalidad: nada de esta lista se pierde sin una decisión del dueño.

**Verifica antes de afirmar** (AGENTS.md §2). Esto es una foto del código en esa fecha: antes de diseñar sobre una pantalla, abre su ruta y sus componentes y confirma que siguen así. Si encuentras algo distinto, actualiza esta skill.

## 1. Tamaños y temas

**Tres layouts**, no dos (`src/components/templates/DashboardShell.tsx`):

| Tamaño | Ancho | Navegación | Hojas (`organisms/Sheet.tsx`) |
|---|---|---|---|
| Móvil | menos de `md` (768 px) | `BottomNav`: Inicio, Cuentas, **+** al centro, Movimientos, Ajustes; respeta el área segura | Suben desde abajo (`rounded-t-sheet`) |
| Tableta | `md` a `lg` (768 a 1023 px) | Encabezado arriba + `MobileNavDrawer` (destinos, Nueva cuenta, Instalar app, Cerrar sesión) | Diálogo centrado |
| Escritorio | `lg` o más (1024 px) | `Sidebar` fijo + encabezado con buscador, buzón, sol/luna y perfil | Diálogo centrado; el Buzón es panel derecho a toda altura |

**Temas** (Ajustes › Apariencia, `prefs.appearance.modes`): **Hueso** (claro cálido), **Tinta** (oscuro) y **Automático** (sigue al sistema). Se guarda en `profiles.theme_preference` y lo sincroniza `providers/ThemeSync.tsx`. El encabezado tiene un atajo sol/luna. La PWA cambia el color de la barra del navegador con el tema.

**Idiomas:** todo existe en `src/shared/i18n/messages/es.json` y `en.json`. Los textos en inglés suelen ser más largos: prueba los cuadros con ambos.

## 2. Rutas

| Ruta | Pantalla | Acceso | Archivo |
|---|---|---|---|
| `/` | Portada | Público | `app/page.tsx` → `templates/LandingTemplate.tsx` |
| `/sign-up` | Crear cuenta | Público | `app/(auth)/sign-up/page.tsx` + `templates/AuthShell.tsx` |
| `/sign-in` | Iniciar sesión | Público | `app/(auth)/sign-in/page.tsx` |
| `/auth/callback` | Regreso de Google (sin pantalla) | — | `app/auth/callback/route.ts` |
| `/onboarding` | Configura tu cuenta | Con sesión | `app/(auth)/onboarding/page.tsx` + `dashboard/OnboardingForm.tsx` |
| `/dashboard` | Inicio | Con sesión | `app/(dashboard)/dashboard/page.tsx` |
| `/accounts` | Cuentas (`?accountId=`) | Con sesión | `app/(dashboard)/accounts/page.tsx` |
| `/accounts/import` | Importar estado | Con sesión | `statements/StatementImportView.tsx` |
| `/transactions` | Movimientos (`?tagId`, `type`, `accountId`, `categoryId`, `search`) | Con sesión | `app/(dashboard)/transactions/page.tsx` |
| `/settings` | Ajustes (`?tab=`) | Con sesión | `settings/PreferencesSection.tsx` |
| cualquiera con sesión | Error de pantalla | Con sesión | `app/(dashboard)/error.tsx` |

Sin sesión, las rutas con sesión mandan a `/sign-in` (`shared/auth/route-gate.ts`).

## 3. Flujos

1. **Registro:** Portada → Crear cuenta (nombre, correo, contraseña de 6+, o Google) → si se exige confirmar el correo, solo sale un toast → Onboarding (Paso N de 4: nombre, contraseña si entró con Google, primera cuenta con banco y saldo, moneda principal DOP o USD) → Inicio con el tour (`organisms/AppTour.tsx`, 3 paradas: Tu cifra, Tus tarjetas, Primeros pasos).
2. **Entrar:** correo y contraseña o Google → `/auth/callback` → Inicio u Onboarding. Errores en línea bajo el formulario.
3. **Primeros pasos** (`dashboard/GettingStarted.tsx`): 4 pasos (movimiento, correos del banco, estado PDF, estilo de tarjeta), se marcan solos o tocando su círculo, progreso «N de 4», Ocultar con Deshacer. «Muéstrame» lleva al control con una tarjeta de foco.
4. **Registrar movimiento** (`Transactions/TransactionForm.tsx`): Salida, Entrada o Traspaso; cuenta o Efectivo; categoría; fecha; etiquetas; descripción. Variantes: traspaso con destino, entre monedas con tasa y «Llega ≈», comisión DGII 0.15 % o «Sin comisión DGII», tarjeta bimoneda con lado DOP | USD, «Desglosar recibo» en ítems. Sin conexión: botón «Sin conexión», lo escrito se conserva.
5. **Detalle del movimiento** (`TransactionDetailView.tsx`) → Editar → Eliminar con confirmación; «Ver correo» si vino de un correo. **Dirección aprobada (2026-12-15), sin construir:** "tu tarjeta y su recibo", ver `ybank-design` › Lenguaje de objetos.
6. **Cuentas:** carrusel (`accounts/AccountCarousel.tsx`), lo de abajo sigue a la tarjeta en foco; panel del mes (`MonthLedgerPanel.tsx`) o de crédito (`CreditCardPanel.tsx`); movimientos de esa cuenta. Presión larga o hover → `organisms/CardInspectOverlay.tsx`. Editor de cuenta (`AccountFormWrapper.tsx`) con pestañas Datos, Base, Color, Forma, Acabado; campos por tipo (ahorros, corriente, crédito, efectivo, inversión); crédito con límite, corte, pago y bimoneda; tarjetas de débito ligadas. Archivadas (`ArchivedAccounts.tsx`): reactivar o eliminar si no tiene movimientos.
7. **Pagar tarjeta** (`NextPaymentBlock.tsx` → `CardPaymentSheet.tsx`): Mínimo, Al corte, Todo; desde cuenta o efectivo; tasa si cruza monedas. **Registrar corte** (`CardStatementSheet.tsx`). Estado «corte desconocido».
8. **Buzón** (`Transactions/InboxSheet.tsx`): recibos que se deslizan (derecha anota, izquierda quita), avisos del banco, «¿Es tu cuenta?» (`OwnAccountCard`), traspaso propio (`OwnTransferCard`), destino de traspaso (`TransferDestinationCard`), cuenta que no está en YBank (crear o reactivar y volver a leer), estado llegado por correo. «Ver correo» (`InboundEmailView.tsx`). Vacío: «Buzón al día».
9. **Correos del banco** (`settings/BankEmailsTabPanel.tsx`): dirección de YBank para copiar, proveedor Gmail, Outlook u Otro, pasos con estado, filtro de remitentes, dominios por banco.
10. **Importar estado** (`statements/*`): elegir cuenta y «Cambiar cuenta», historial de cortes → archivo PDF (APAP, BHD, LAFISE, Popular, Qik ahorro y tarjeta, Scotiabank), Excel o CSV → clave del PDF → leyendo, comparando → cuenta nueva desde el estado (`StatementNewAccountForm`) o archivada → mapeo de columnas (`StatementMappingStep`) → revisión y conciliación con preguntas de traspasos (`StatementReviewStep`; si el PDF trae el saldo de hoy: «El banco dice que hoy tienes…» con la opción de ajustar el tuyo) → confirmación (`StatementConfirmStep`). Errores: formato, vacío, ilegible, banco desconocido, sin estado para esa moneda, sin cuentas.
11. **Importar cuentas en lote** (`settings/ImportAccountsTabPanel.tsx`): plantilla → subir → validar → errores por fila → crear → listo.
12. **Buscar** (`organisms/CommandPalette.tsx`, ⌘K o lupa): cuentas, movimientos, categorías, etiquetas.
13. **Ajustes:** Moneda, Apariencia, Metas, Correos del banco, Importar cuentas, Perfil (foto, nombre, teléfono, bio, idioma, repetir guía, código fuente, cerrar sesión), Ideas y, solo para el admin, Taller. Encabezado con avatar y resumen (`SettingsHero.tsx`), que no sale en Taller.
    - **Ideas** (`settings/ideas/IdeasTabPanel.tsx`, `?tab=ideas`): ficha en blanco (Idea, Mejora o Algo no funciona), mazo con deslizar o botones, talón que se perfora por etapa (con la etapa actual escrita y su color), dorso con las notas como papelitos, ficha de tamaño fijo, retirar con confirmación, logro con «Muéstrame». En pantallas grandes, formulario a la izquierda y «Mis ideas» a la derecha. La pestaña cuenta las notas sin leer.
    - **Taller** (`WorkshopTabPanel.tsx`, `?tab=taller`; para los demás abre Moneda): montones por tipo, sellar la etapa siguiente, descartar con razón, destino al terminar, nota interna. La pestaña cuenta las fichas nuevas.
14. **Movimientos:** filtros por tipo, categoría, fechas (atajo Hoy), búsqueda, etiqueta, chips de filtros activos, lista por día, paginación.

## 4. Hojas y superposiciones

| Superficie | Móvil | Tableta y escritorio |
|---|---|---|
| Nuevo / editar movimiento, Detalle | Hoja inferior | Diálogo centrado |
| Editor de cuenta (5 pestañas) | Hoja inferior grande | Diálogo ancho (`lg`) con la tarjeta en vivo |
| Inspeccionar tarjeta | Pantalla completa | Superposición |
| Pagar tarjeta, Registrar corte, Archivadas, Confirmar eliminar | Hoja inferior | Diálogo |
| Buzón | Hoja alta (88 dvh) | Panel derecho a toda altura |
| Ver correo | Hoja | Dentro del panel |
| Buscar | Hoja inferior | Diálogo centrado |
| Tour y focos | Tarjeta flotante con halo | Igual |
| Menú lateral | — | Solo tableta |
| Toasts (`sonner`) | Abajo, sobre la barra | Abajo |

## 5. Estados que cada pantalla necesita

- **Carga:** esqueletos por bloque (`atoms/Skeleton.tsx`, `organisms/HomePreviewSkeleton.tsx`); no hay `loading.tsx` global.
- **Vacío:** `molecules/EmptyState.tsx`. Movimientos tiene 5 vacíos (general, por filtros, por período, por cuenta, sin conexión).
- **Error:** bloque con «Reintentar» (saldo, desglose, libro, buzón, correos); `error.tsx` para la pantalla entera.
- **Sin conexión:** formulario de movimiento, filtros de Movimientos (filtra lo guardado y lo dice) y estado por correo.
- **Inicio, por bloque:** sin cuentas, sin gastos del mes, sin tasa (cada moneda aparte), salud de crédito (sin tarjetas, sin deuda, sin límite, sin tasa, corte hoy, mañana o en N días).

En móvil, la salud de crédito va entre el total y las tarjetas y «Por revisar» no sale en Inicio. En escritorio, grilla 7/5 con salud de crédito y «Por revisar» a la derecha.

## 6. Claro y oscuro: dónde mirar

- **Tarjetas** (`organisms/YCard.tsx`, `LiquidCard.tsx`): 3 bases (plana, degradado, materia), 12 colores, 7 patrones con 3 intensidades, 3 acabados (mate, metal, holo). Prueba hueso sobre Hueso y tinta sobre Tinta.
- **Logos de bancos** (`atoms/BankMark.tsx`): los oscuros se pierden en Tinta.
- **Tonos de estado:** uso y salud de crédito, vencimientos, diferencias de conciliación, montos.
- **Gráficos:** desglose por categoría, ritmo de gasto, `BudgetBar`.
- **Correo del banco:** su HTML trae sus colores; en Tinta necesita un marco propio.
- **Recibo** del Buzón y `TransferReceiptFrame`, `AchievementBadge`, anillos de foco, halo del tour, esqueletos.
- **Fondos en movimiento** (líneas tipo Qik): intensidad distinta por tema y respeto a `prefers-reduced-motion`.

## 7. Tamaño del trabajo

Unas 11 pantallas y 14 hojas. Con los pasos internos (4 de onboarding, 8 pestañas de Ajustes (una solo del admin), unos 12 de Importar estado, 5 del editor, 7 tipos de tarjeta del Buzón) salen cerca de 60 vistas; por 2 tamaños y 2 temas, unos 240 cuadros antes de estados vacíos y de error.

## 8. Lo que no existe hoy (posibles cuadros nuevos)

- Recuperar contraseña.
- Pantalla de «Revisa tu correo» tras registrarse con confirmación (hoy solo un toast).
- Motivo en `/sign-in` cuando llega con `?error=session_expired` o `?error=auth_callback_failed` (la pantalla no lo lee).
- Página 404 propia y error para rutas públicas.
- Propuestas de `docs/propuestas/` (presupuestos y metas, pago por corte, conciliación, estados de transferencias propias): hipótesis, no pantallas.

## 9. Relación con otras skills

Para tokens, componentes, movimiento y reglas anti-UI genérica, usa `ybank-design`. Esta skill dice **qué** pantallas y estados existen; `ybank-design` dice **cómo** se ven.
