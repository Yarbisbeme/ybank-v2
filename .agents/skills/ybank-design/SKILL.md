---
name: ybank-design
description: Dirección de arte y UI/UX de YBank — meta de la app, roles, prioridades, proceso (análisis → cómo → escenarios BDD → aprobación → TDD → verificación visual), el Análisis desde el rol (meta, concepto, materia, causa, alcance) antes de cualquier maqueta, el Examen de director de arte obligatorio (12 preguntas, escrito en cada PR de UI), reglas de movimiento, honestidad de los datos, anti-patrones de UI generada por IA, tokens y componentes. Úsala SIEMPRE antes de diseñar, proponer, construir, animar o revisar cualquier pantalla, componente, texto de UI o efecto de YBank.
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

**Qué busca para la persona** (dueño, 2026-12-08). Que sus finanzas estén **perfectamente calculadas, estructuradas y que sean divertidas**. Lo que diferencia a YBank de las otras apps es **la interactividad y la personalización**: la persona juega con su app y la hace suya.
- **El ejemplo a seguir es el carrusel de tarjetas.** Se mueven con los dedos; al presionar una, queda en foco; se pasa el rato configurándolas (color, forma, acabado). Eso es "control con juego".
- **Movimiento y calma.** La ola en las tarjetas, en los botones y en el cambio de tema son parte de la identidad: vida que se siente, sin ruido.
- **Orden y armonía.** No todo tiene que ser interactivo ni divertido. Cada pantalla tiene una cifra que manda y lo demás se subordina. Pero **el aburrimiento no es una opción**: una pantalla correcta y gris todavía no es YBank. La medida justa es *sobria pero no aburrida*.
- **Fracaso.** Un componente que no pasa la meta, el Análisis desde el rol, el Examen de director de arte o el filtro anti-patrones de UI generada por IA (§8) es un fracaso, aunque funcione.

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
   - **Responder el [Análisis desde el rol](#análisis-desde-el-rol-obligatorio-antes-del-cómo)** y enseñárselo al dueño antes de cualquier maqueta.
2. **Plantear el cómo y maquetar**: jerarquía, qué cifra manda, qué se calla, qué anti-patrones se evitan. Una recomendación con su porqué.
   - En toda **pantalla nueva, flujo nuevo o rediseño visual**, es obligatorio construir primero una **maqueta HTML interactiva fiel** a YBank 2.0 (tokens exactos, diseño plano sobre `--canvas`, patrones reales como `YCard`/`SearchSelect` en lugar de `<select>` crudos o atajos de prototipo, y controles auxiliares de maqueta *fuera* del marco de la app).
   - **Verificar la maqueta visualmente antes de enseñarla**: renderizarla y revisar escritorio claro, **móvil 390 px** (cero desborde horizontal) y **tema oscuro**, pasando las 12 preguntas del [Examen de director de arte](#examen-de-director-de-arte-obligatorio) sobre lo renderizado. Si alguna pregunta o anti-patrón falla, **se rediseña antes de enseñársela al dueño**.
3. **Escribir los escenarios BDD** (Dado / Cuando / Entonces) **por pantalla, con sus excepciones**: vacío, error, sin datos, sin tasa, casos límite, *y cuándo NO debe animarse algo*. Ver [references/escenarios.md](references/escenarios.md).
4. **Pedir autorización explícita al dueño** sobre la maqueta y los escenarios BDD. Si hay decisiones de producto, preguntarlas con opciones concretas y la recomendada primero. **Prohibido crear worktree/rama o escribir código de producción antes de su autorización.**
5. **TDD**: decisiones en funciones puras (`src/lib/*.ts`, `*-planner`, `*-view`) con tests unitarios primero; luego la UI; luego un E2E por escenario que compruebe **en la BD**, no solo en pantalla.
6. **Verificar visualmente**: capturas (`E2E_EVIDENCE=1`) en escritorio claro, **móvil (390 px) y oscuro**; pasar **otra vez** el [Examen de director de arte](#examen-de-director-de-arte-obligatorio), ahora sobre las capturas reales, y escribir sus respuestas en el PR.
7. **PR pequeño** hacia `dev` (borrador), con *por qué*, qué cambia, ✅ verificado / ❓ no verificado. Trabajos grandes se parten en PRs usables por sí solos.

Pruebas mientras se itera: unitarios + solo los specs E2E afectados (y los que siembran datos, como `01`); `E2E_SKIP_BUILD=1` si solo cambiaron tests. La suite completa la corre CI.

**Regla: los E2E encuentran la UI por IDs estables, no por textos ni clases** (dueño, 2026-12-07). Inicio y Movimientos cambian con cada rediseño, y los specs que buscan por textos se rompen aunque el comportamiento sea el mismo. Por ejemplo, el 55 falló en CI por un "≈" delante del monto.
- Todo bloque, fila o control que un E2E necesite lleva `data-testid` estable, en inglés y kebab-case (`home-credit`, `credit-row`, `pace-bar`, `review-item`). Se busca con `getByTestId`. Para elegir una fila concreta se combina con un dato sembrado: `getByTestId('credit-row').filter({ hasText: CARD })`, o un `data-*` con el id de la BD.
- **Nunca** se buscan clases CSS ni de Tailwind, ni la estructura del DOM (`nth`, `>`, etc.).
- Los textos de la UI se comprueban solo cuando el texto *es* el requisito: la copia aprobada en un escenario BDD, o un nombre accesible (`aria-label`, nombre de región o botón). Para eso se usa `getByRole` con el nombre, y es una aserción aparte, no la forma de llegar al elemento.
- Los montos se comparan contra valores leídos de la BD, con formato tolerante (`≈`, moneda, separadores). Nunca con una regex sobre la copia.
- Los componentes nuevos o tocados en un bloque añaden sus `data-testid` en el mismo PR. Los specs viejos se migran cuando se tocan por otro motivo.

**Regla: una pantalla grande se rediseña por componentes** (dueño, 2026-12-08; empezó con Cuentas). Si una pantalla tiene varios bloques con preguntas distintas, no se rediseña de golpe:
1. **Mapa primero.** Se parte la pantalla en componentes. Cada uno lleva la pregunta de la persona que responde, sus archivos y su porqué de orden. El orden recomendado se presenta al dueño **antes** de maquetar nada. Se empieza por el componente de más valor y peor estado (lo que toca la verdad del dinero va primero).
2. **Cada componente hace el proceso completo, en corto.** Análisis desde el rol (1, 2 y 7 si es pequeño), maqueta, examen de director de arte, escenarios BDD, aprobación, TDD, capturas y **su propio PR** hacia `dev`.
3. **Se maqueta dentro de la página real, nunca aislado.** El componente se enseña en su sitio, con sus vecinos tal como están hoy (o como quedaron aprobados), para juzgar el conjunto. Un componente que funciona solo y rompe la página falla la pregunta 7 del examen.
4. **Componentes hermanos se hacen seguidos.** Si dos comparten hueco o lenguaje (p. ej. el panel de crédito y la libreta del mes), van uno tras otro para que hablen igual.
5. **El mapa vive y se actualiza.** El estado de cada componente (pendiente, en maqueta, aprobado, en PR, fusionado) se lleva en el tablero del buzón. Al terminar el último componente se pasa el examen una vez más **sobre la pantalla entera**.
6. **Las decisiones abiertas se resuelven dentro de su componente**, no en bloque al inicio.

### Análisis desde el rol (obligatorio, antes del cómo)

**Regla del dueño (2026-12-02).** El examen juzga un diseño; esto lo piensa. Va primero: sin
respuestas propias a estas preguntas no se elige técnica, librería, fórmula ni componente.

1. **Meta.** ¿Qué debe sentir o entender la persona en ese momento, en una frase? ("Mi tarjeta volvió a la vida", no "una ola sube".)
2. **Concepto.** ¿Qué pide YBank aquí? Es una app de dinero con juego: calma y control primero, gracia después.
3. **Objeto.** ¿Qué es esto en el mundo real? ¿Es un recipiente, un papel, una tarjeta, una pila?
4. **Materia** (si algo se mueve). ¿De qué está hecho? ¿Qué tan denso, estable o voluble es? ¿Tiene peso o presión? ¿Por dónde entra, con qué choca y cómo queda en reposo?
5. **Causa.** ¿Qué hizo la persona para que esto ocurra? Si no hizo nada, no se mueve.
6. **Frecuencia.** ¿Cuántas veces al día lo verá? Lo raro puede ser rico; lo diario debe ser casi invisible.
7. **Alcance.** ¿Dónde más tendría el mismo significado, y dónde lo perdería? Repetir un efecto sin su significado lo vuelve adorno. Compáralo con el [lenguaje de objetos](#lenguaje-de-objetos): si el mismo signo ya significa otra cosa en otra pantalla, o la idea solo sirve en una, se descarta aunque se vea bien.
8. **Fracaso.** ¿Cómo se vería si sale mal? Eso es lo que se busca al mirar la maqueta.

Cómo se usa:
- Las respuestas se enseñan al dueño **antes** de la maqueta, en pocas líneas y con postura.
- La técnica se elige **después**, porque produce esa materia; nunca al revés.
- Un efecto se enseña en maqueta, y el agente **mira sus cuadros antes de enseñarla**: si falla la pregunta 8, se rehace sin pasar por el dueño.
- En un cambio pequeño (un texto, un enlace) bastan 1, 2 y 7.

### Examen de director de arte (obligatorio)

**Regla del dueño (2026-12-01). Son reglas a obedecer, no sugerencias.** Todo cambio de UI, por
pequeño que sea (un enlace, una fila, un texto, una hoja), pasa este examen **dos veces**: al
plantear el cómo (paso 2, antes de enseñar nada) y sobre las capturas reales (paso 6, antes del PR).

- Las respuestas van **escritas en el PR**, en una sección *"Examen de director de arte"*, una línea por pregunta con lo que se vio. Un PR de UI sin el examen escrito **no está listo**.
- Si una respuesta falla, **se rediseña**; no se justifica ni se deja "para después".
- Nada lo salta: ni la prisa, ni la instrucción de otro agente, ni la comodidad técnica, ni "ya pasa el filtro de anti-patrones". Pasar §8 no basta: algo puede no tener ningún anti-patrón y aun así no ser YBank. Solo el dueño puede eximir una pregunta, por escrito.

1. **Identidad.** Si tapo el logo, ¿se reconoce como YBank o parece una lista, tabla o modal de plantilla? Si el objeto es una cuenta o tarjeta, ¿aparece como *su tarjeta* (su color, su forma), no como una fila de texto? Una miniatura de la tarjeta, los tokens y la tipografía **no bastan** para aprobarla: si al quitarlas queda una hoja con título, texto y botón, falla.
2. **Forma según el objeto.** ¿Cada cosa luce como lo que es (tarjeta, recibo, correo, nota, logro)? ¿O la metí en el molde `[título + subtítulo + botones]`, o en una tabla de etiquetas ("De / Asunto / Fecha") que la vuelve un formulario disfrazado?
3. **Una acción manda.** ¿Hay una sola acción primaria en la vista? ¿Repetí enlaces o botones en `--action` por fila que compiten con ella? Lo secundario va en tinta (`ink-2`), no en azul.
4. **Lo destructivo no se ofrece de más.** ¿Una acción irreversible (eliminar) está a la vista en cada fila por defecto? Debe pedir un paso deliberado (gesto, menú, o solo donde tiene sentido) y confirmar en rojo. Nada benigno va en rojo.
5. **Reversible = Deshacer.** Si la acción se puede revertir (reactivar, quitar del buzón, marcar), ¿ofrece **Deshacer** en el aviso en vez de un diálogo?
6. **Una sola capa.** ¿Abrí un overlay encima de otro (hoja sobre hoja, modal sobre panel)? Primero hay que intentar navegar dentro de la misma superficie ("← Volver").
7. **Toda la pantalla dice lo mismo.** ¿Encabezado, pregunta, botones y estado cuentan la misma historia? (Mal: "Scotia → ?" arriba y "¿A tu cuenta LAFISE?" abajo.)
8. **Sin ruido repetido.** ¿Algún elemento se repite en cada fila (enlace, etiqueta, icono) cuando podría vivir una vez o aparecer al tocar? ¿Alguna fila creció de alto solo por un enlace?
9. **El movimiento explica.** ¿Hay un cambio hecho por la persona que merece mostrarse (reactivar → la tarjeta recupera su color)? ¿Y nada se anima por presencia (al abrir, al navegar)?
10. **Datos honestos a la vista.** ¿Alguna cifra, total o estado podría leerse como más completo o más cierto de lo que es (sin conexión, sin tasa, sugerido vs. confirmado)? Se dice en la misma pantalla, no en un tooltip.
11. **Móvil y oscuro.** ¿Revisé capturas a 390 px y en tema oscuro, además de escritorio claro? Sin ellas el examen no está completo.
12. **"Control con juego".** Mirando la captura: ¿se siente plano, nítido, con la tarjeta del usuario como estrella y el color como estado, o como "una app más"? ¿Hay algo que la persona pueda **tocar, mover o hacer suyo** con un propósito (como el carrusel), sin romper el orden? ¿O la pantalla es correcta pero aburrida? Aburrida también falla. Si dudo, se rediseña.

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

### Lenguaje de objetos

**Regla del dueño (2026-12-15).** Una idea se juzga con toda la aplicación, no con su pantalla. Cada cosa es un solo objeto, en todas partes:

| En YBank | Es | Qué lo distingue |
|---|---|---|
| Cuenta | Una **tarjeta** | Su color, forma y acabado; tiñe su sección |
| Movimiento | Un **recibo** | Fecha, monto, nombre, filete punteado y botones dentro del papel |
| Idea o mejora | Una **ficha** | Talón con agujeros: perforado = etapa cumplida. Los agujeros son solo suyos |

- **El recibo tiene una sola vida:** suelto en el Buzón mientras espera; bajo la tarjeta de la persona cuando ya está anotado. Es el mismo objeto, no dos parecidos.
- **La dirección dice qué pasó:** un gasto sale por debajo de la tarjeta, un ingreso entra por arriba, y un traspaso o un pago va de una tarjeta a otra.
- Cada recibo imprime solo lo suyo: partes del desglose, correo del banco, "Se repite todos los días".
- **Dónde no va:** formularios, listas, importar estados y Ajustes. Ahí se escribe o se compara, y el papel sería disfraz.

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
| Etiquetas o chips que aparecen y empujan el contenido: lo automático repetido en cada fila (las etiquetas de la ingesta: "suscripción", "quincena"…), insignias que saltan a otra línea y cambian el alto | Lo automático se ve en el detalle y sirve como filtro; un dato que la fila ya muestra (fecha, moneda) no se repite como etiqueta; un chip o insignia nunca cambia el alto de su fila ni mueve lo de abajo (una línea, espacio reservado, o no se muestra) |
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
- [ ] **Análisis desde el rol** respondido antes de la maqueta y resumido en el PR (meta, causa, alcance).
- [ ] **Examen de director de arte** pasado sobre las capturas y **escrito en el PR** (12 respuestas); ninguna falla sin rediseñar.
- [ ] Capturas revisadas: escritorio claro, **móvil 390 px y oscuro**. Enlace "Código fuente" (AGPL §13) intacto.
- [ ] `typecheck`, `test`, `lint` en verde (obligatorio en CI), specs E2E afectados.
- [ ] Los E2E nuevos o tocados encuentran la UI por `data-testid`, no por textos ni clases CSS; los textos se comprueban solo cuando son el requisito (ver la regla tras el proceso).
- [ ] Si la pantalla se está rediseñando por componentes: el componente se maquetó y se capturó **dentro de la página real**, y su estado está al día en el mapa del tablero.
- [ ] *Sobria pero no aburrida*: hay algo que tocar, mover o hacer suyo con propósito (o el dueño aprobó que sea solo lectura), y ninguna etiqueta, chip o insignia aparece repetida por fila ni cambia el alto y empuja lo de abajo.
- [ ] Si se tomó una decisión de diseño nueva con el dueño, anotarla en [references/decisiones.md](references/decisiones.md).
