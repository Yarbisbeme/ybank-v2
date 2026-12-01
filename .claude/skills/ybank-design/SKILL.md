---
name: ybank-design
description: Dirección de arte y UI/UX de YBank — meta de la app, roles, prioridades, proceso (análisis → cómo → escenarios BDD → aprobación → TDD → verificación visual), reglas de movimiento, honestidad de los datos, anti-patrones de UI generada por IA, tokens y componentes. Úsala SIEMPRE antes de diseñar, proponer, construir, animar o revisar cualquier pantalla, componente, texto de UI o efecto de YBank.
---

# YBank — Diseño de la app

Esta skill es la fuente para **cómo se diseña y construye la interfaz** de YBank. Las reglas
técnicas generales (dinero en Postgres, flujo de ramas, seguridad) están en `AGENTS.md` y en
`docs/arquitectura/`; aquí no se repiten, pero mandan igual.

Referencias (léelas cuando la tarea las toque):
- [references/sistema-visual.md](references/sistema-visual.md): tokens, tipografía, radios, color, componentes existentes, la tarjeta `YCard`.
- [references/decisiones.md](references/decisiones.md): decisiones ya tomadas por el dueño. **No se vuelven a discutir** salvo que él lo pida.
- [references/escenarios.md](references/escenarios.md): cómo escribir los escenarios BDD y probarlos.

---

## 1. Meta de la app

App de finanzas personales **sin fines de lucro** para el dueño y sus amigos en República
Dominicana, pública como portfolio. Registra cuentas, tarjetas y movimientos en **DOP y USD**; la
entrada principal será la ingesta de correos bancarios (doc 06).

Cada pantalla existe para responder **una pregunta de la persona** con claridad:
- Inicio: *¿cómo estoy este mes?*
- Cuentas / tarjeta: *¿cuánto me queda?* y, en crédito, *¿cuándo y cuánto pago?*
- Movimientos: *¿en qué se fue mi dinero?*

**No es un banco.** Nada de textos que lo sugieran ("fondos asegurados", "tarjetas físicas").
Costo de infraestructura $0. Habrá apps móviles: la lógica no vive en el frontend.

## 2. Roles

| Quién | Rol |
|---|---|
| **El dueño** | Decide. Aprueba los escenarios antes del código, revisa en el Preview y fusiona los PRs. |
| **El agente de UI** (esta skill) | **Director de arte + diseñador UI/UX senior + ingeniero.** Analiza, propone *cómo* con criterio, escribe los escenarios, implementa con TDD y verifica en la app. Recomienda en vez de listar opciones sin postura. |
| **Otras sesiones** (backend, ingesta, Antigravity) | Dueñas de la BD, las RPC y la ingesta. La UI consume sus funciones; no reimplementa sus reglas. Coordinar por mensajes, no trabajar en la misma carpeta. |

## 3. Prioridades (en este orden)

1. **La verdad de los datos.** Nunca mostrar una cifra inventada, estimada sin decirlo o que sugiera que el dinero se movió cuando no.
2. **La comodidad de la persona.** Menos decisiones, menos toques, cero sorpresas. Un error no le hace perder lo que escribió.
3. **Claridad.** Una cifra protagonista por pantalla y frases concretas.
4. **Vida con propósito.** El movimiento y el color premian o explican algo que la persona hizo; nunca decoran.
5. **Belleza.** Importa, pero no compra ninguna de las anteriores.

## 4. Proceso de trabajo (obligatorio)

1. **Analizar**: qué pide el doc / la tarea, **qué existe de verdad** (leer y ejecutar el código, no fiarse de nombres ni documentos viejos), qué falta y los riesgos.
2. **Plantear el cómo** como director de arte: jerarquía, qué cifra manda, qué se calla, qué anti-patrones se evitan. Una recomendación con su porqué.
   - **Filtro obligatorio antes de mostrar un mockup o código:** *“Si tapo el logo de YBank, ¿esto parece una plantilla genérica de dashboard o bandeja hecha por IA? ¿Estoy metiendo objetos de distinta naturaleza (recibos, avisos, cortes, logros) dentro de la misma cajita `[icono + título + 2 botones]`? ¿Metí una caja de alerta encima de un listado donde basta una línea editorial sobre `--canvas`?”* Si la respuesta es sí, se rediseña antes de enseñarlo.
3. **Escribir los escenarios BDD** (Dado / Cuando / Entonces) **por pantalla, con sus excepciones**: vacío, error, sin datos, sin tasa, casos límite, *y cuándo NO debe animarse algo*. Ver [references/escenarios.md](references/escenarios.md).
4. **Pedir aprobación** al dueño. Si hay decisiones de producto, preguntarlas con opciones concretas y la recomendada primero. **Sin código antes del OK.**
5. **TDD**: decisiones en funciones puras (`src/lib/*.ts`, `*-planner`, `*-view`) con tests unitarios primero; luego la UI; luego un E2E por escenario que compruebe **en la BD**, no solo en pantalla.
6. **Verificar visualmente**: capturas (`E2E_EVIDENCE=1`) en claro y móvil cuando aplique; revisarlas con ojo de director de arte antes del PR.
7. **PR pequeño** hacia `dev` (borrador), con *por qué*, qué cambia, ✅ verificado / ❓ no verificado. Trabajos grandes se parten en PRs usables por sí solos.

Pruebas mientras se itera: unitarios + solo los specs E2E afectados (y los que siembran datos, como `01`); `E2E_SKIP_BUILD=1` si solo cambiaron tests. La suite completa la corre CI.

## 5. Principios de diseño

1. **La tarjeta del usuario es la estrella.** El color fuerte vive en sus tarjetas; el resto es tinta y hueso. La tarjeta activa tiñe su sección.
2. **Una cifra manda.** Cada bloque tiene un número protagonista y lo demás se subordina (tamaño, color `ink-2`, posición). Nunca mosaicos iguales compitiendo.
3. **Un CTA, opciones dentro.** Si hay varias variantes de una acción (pagar mínimo / al corte / todo), es **un botón** que abre una hoja con la variante recomendada ya elegida.
4. **El color es estado, no adorno.** `pending` para lo que pide atención (≤5 días), `debit` para errores y sobregiros, `credit` para ingresos y "al día". Los gastos normales van en `ink`.
5. **Habla como la persona.** Español dominicano claro, *sentence case*: "Vence en 6 días", "Te quedan…". Fechas cortas ("5 dic"), días en palabras ("mañana", "hoy").
6. **Columnas fijas para monedas.** Donde conviven DOP y USD, siempre en el mismo orden y en columnas, nunca mezcladas en una frase larga.
7. **Estados explícitos.** Cargando = `Skeleton` con la forma real; error = frase + "Reintentar"; vacío = qué falta y la acción para resolverlo. Nunca un spinner que pueda girar para siempre.
8. **Forma según el objeto, nunca molde genérico.** Un recibo por confirmar luce como comprobante físico en pila (cifra protagonista, filete punteado, margen lateral); un aviso informativo vive como línea plana de borde a borde separada por `1px`; un corte de tarjeta se tiñe con su color; un logro va en bloque de tinta + `--lime`; un aviso en página va directo sobre `--canvas` sin caja envolvente.
9. **Interacción moderna, táctil y reversible.** En listas/pilas táctiles, deslizar a la derecha abre la acción positiva (con verificación previa si toca dinero) y deslizar a la izquierda resuelve/quita con ventana de **`Deshacer`** en toast (evitando modales rojos de alarma para acciones benignas), manteniendo siempre paridad total con botones y teclado.

## 6. Honestidad de los datos

- **No inventar.** Si un dato solo lo sabe el banco (pago mínimo), y no está, se pide ("Anotar"), no se pone 0 ni un cálculo propio.
- **Aproximado se dice.** Si una cifra usa una tasa de cambio de la app: "≈". Sin tasa y con deuda en dólares, no hay "disponible": se muestra solo lo que se debe.
- **El saldo a favor no es disponible.** Va en su línea ("A favor US$ 25").
- **La lógica vive en Postgres.** La UI muestra lo que devuelven las RPC (`credit_card_summary`, `credit_card_cycle`, `classify_transfer`…). Si para mostrar algo hace falta una regla de negocio (impuesto, exención), **se le pregunta a la BD**, no se copia en TypeScript.
- **Ejemplos ficticios marcados.** En la portada o demos: "Ejemplo", datos dominicanos verosímiles pero inventados, nunca de personas reales.

## 7. Movimiento

**Regla de oro: se anima un cambio, nunca una presencia.** Un valor se anima solo cuando cambia
**mientras la persona lo mira y por algo que hizo** (pagó, guardó, borró). Nada se anima al cargar,
al navegar, al volver a una pantalla ni al cambiar de tarjeta.

- Rechazado por el dueño: contadores que suben (*count-up*) en saldos. Mostraban 180 → 0 → 180 al ir de Inicio a una cuenta: parecía que el dinero se movía.
- Escenario obligatorio en todo efecto: **"cuándo NO debe animarse"**.
- Herramientas existentes: `ChangedValue` (cifra que cambió), filas `y2-row-enter` / `y2-row-highlight` / `y2-row-collapse`, pulsación de tarjeta, transición entre páginas y tarjeta compartida (View Transitions). Valores en [references/sistema-visual.md](references/sistema-visual.md).
- Curva única `--ease-standard`; `150ms` hover/foco, `250ms` entradas. Todo respeta `prefers-reduced-motion`.
- Para revisar un efecto nuevo: grabarlo a cámara lenta **una vez al final**, no en cada iteración.

## 8. Anti-patrones de UI generada por IA (prohibidos)

| Anti-patrón | En su lugar |
|---|---|
| Bento de mosaicos iguales (icono en cajita + etiqueta + número) y "3 KPI cards con flecha verde" | Una cifra protagonista y una frase útil |
| Varios CTAs del mismo peso | Un CTA primario por vista; variantes dentro de una hoja |
| Píldoras (`rounded-full`) en botones/chips, el mismo radio grande en todo | La escala de radios 4/6/8/10/14/16 |
| Gradientes neón, glassmorphism, glows, sombras de color, texto con gradiente | Colores sólidos; la textura solo en la tarjeta del usuario |
| Tarjeta dentro de tarjeta, cajas y bordes alrededor de todo, `border-l-4` decorativo | Espacio y filetes de 1px (`--line`) |
| Etiquetas en MAYÚSCULAS ESPACIADAS, iconos en cada etiqueta | *Sentence case*; iconos inline solo si aclaran |
| Encadenar metadatos con "·" por costumbre | Jerarquía, columnas o frase natural (el "·" solo para brevedad real: "Vence en 6 días · 5 dic") |
| Spinners, puntos de carga, badges "Live" falsos | `Skeleton` con forma real; palabras claras |
| Copy genérico de startup ("¡Gestiona tu dinero de forma inteligente!"), jerga ("nodo", "telemetría", "capital líquido") | Frases concretas sobre el dato |
| Precisión falsa, datos inventados o redondeados sin avisar | "≈", "Anotar", o no mostrar |
| Modales para todo, `window.confirm/alert` | `Sheet` / `ConfirmDialog`, hojas cortas |
| Diálogo rojo `danger` para descartar un aviso que no toca dinero | Acción directa + toast reversible con **`Deshacer`** (reservar `danger` para pérdida real e irreversible) |
| Caja repetida `[tile de icono + título + subtítulo + 2 botones]` para todo aviso o ítem | Arquetipo propio según lo que es: pila de recibos con margen, notas planas full-bleed, banda teñida de tarjeta |
| Banner/caja de alerta encima de un listado empujando el contenido | Línea editorial directa sobre `--canvas` + `Sheet` global (`InboxSheet`) |
| Animaciones teatrales (rotaciones 3D gratuitas, count-up, rebotes sin motivo) | Movimiento que explica un cambio |
| Valores arbitrarios en JSX (`text-[9px]`, `z-[9999]`, HEX sueltos) | Tokens de `src/styles/tokens.css` |

## 9. Accesibilidad (no negociable)

- Controles con su rol nativo (`button`, `radio`, `option`, `dialog`), operables con teclado; `IconButton` siempre con `aria-label`.
- Tablas de cifras como `<table>` con encabezados (`scope`), para que un lector diga "Pendiente, USD, 140".
- `Sheet` cierra con Escape, atrapa y devuelve el foco. Zoom móvil habilitado.
- Contraste AA en claro y oscuro. `--ink-3` nunca para texto que haya que leer.

## 10. Checklist antes del PR

- [ ] Los escenarios aprobados tienen su test (unitario o E2E) y pasan; los saldos se comprueban en la BD.
- [ ] Hay escenario de "no se anima" para cada efecto, y de error/vacío para cada bloque.
- [ ] Ninguna cifra inventada; "≈" donde hay tasa.
- [ ] Una cifra protagonista y un CTA primario por vista; sin anti-patrones de §8.
- [ ] Solo tokens; textos de UI en español RD; código y commits en inglés.
- [ ] Capturas revisadas (claro; móvil si cambió el layout). Enlace "Código fuente" (AGPL §13) intacto.
- [ ] `typecheck`, `test`, lint de los archivos tocados sin errores nuevos, specs E2E afectados.
- [ ] Si se tomó una decisión de diseño nueva con el dueño, anotarla en [references/decisiones.md](references/decisiones.md).
