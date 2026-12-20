# Decisiones de diseño del dueño

Registro de lo que ya se decidió. **No se vuelve a discutir** salvo que el dueño lo pida. Al tomar
una decisión nueva, se agrega aquí (fecha, decisión, por qué).

## Movimiento

| Fecha | Decisión | Por qué |
|---|---|---|
| 2026-11 | **Se anima un cambio, nunca una presencia.** Nada al cargar, navegar ni cambiar de tarjeta | Animar la presencia desinforma: parece que el dinero se movió |
| 2026-11 | **Sin count-up** en saldos | Mostraba 180 → 0 → 180 al ir de Inicio a una cuenta |
| 2026-11 | Cambio entre páginas suave, no abrupto (View Transitions) | El salto se sentía brusco |
| 2026-11 | La tarjeta "vuela" entre Inicio y Cuentas (en ambos sentidos) | Continuidad: es el mismo objeto |
| 2026-12-01 | **Ir a Cuentas desde el menú no hace volar ninguna tarjeta.** Solo vuela la tarjeta que se tocó (y la que vuelve) | Tocar una tarjeta es abrir ese objeto; el menú solo navega: animar una tarjeta que no tocaste es animar una presencia (spec `09`) |
| 2026-11 | Listas: filas que entran escalonadas, resaltado del movimiento nuevo, colapso al borrar; pulsación al 97 % en ambas pantallas | Aprobado en el Preview |
| 2026-12-02 | Al reactivar una cuenta, la tarjeta **se llena de su color como un líquido**. Se usan las tres materias de la maqueta (agua, tinta, miel), **elegidas al azar**. Rechazadas: el filtro de golpe, las olas de festones o de mar y el frente "cuadrado" | La tarjeta es el recipiente; el agua debe comportarse como agua, y el azar hace que cada vez se sienta viva |
| 2026-12-02 | **Dónde vive el líquido:** reactivar y crear una cuenta (al azar); cambio de tema (siempre tinta); "Guardando…" se mece abajo sin aparentar avance. **Fuera:** pestañas, pantallas de carga, saldos, salud de crédito, errores y borrar | Significa "algo mío se llenó de vida por algo que hice". Pide un recipiente, una causa y un color propio; si falta uno, es adorno |
| 2026-12-02 | **"Deshacer" vacía la tarjeta** por donde se llenó, desde donde iba; la tarjeta se queda en la hoja mientras dura el aviso | Si entró como un líquido, se va como un líquido; nunca de repente |
| 2026-11 | Efecto en intensidad **media** | La sutil no se notaba en el Preview |
| 2026-11 | Inspeccionar tarjeta en móvil: mantener pulsado, se agranda, se inclina con el dedo, se queda hasta tocar; tamaños y contenido no cambian; movimiento no mecánico | Historia de usuario del dueño y sus correcciones |

## Pantallas y contenido

| Fecha | Decisión | Por qué |
|---|---|---|
| 2026-11 | Un solo componente de tarjetas (`CardStack`) en Inicio y Cuentas | Antes se veían distintas |
| 2026-11 | La raíz `/` es la portada pública; con sesión redirige a `/dashboard` | Portfolio público |
| 2026-12-08 | **Qué busca YBank para la persona** (SKILL.md §1): finanzas calculadas, estructuradas y divertidas; interactividad y personalización como diferencia; el carrusel de tarjetas como ejemplo; movimiento y calma (la ola); orden y armonía, *sobria pero no aburrida* | El dueño vio que la skill decía qué es YBank, no qué busca para la persona; una pantalla correcta y gris no es YBank |
| 2026-12-08 | **Etiquetas y chips no empujan el contenido** (SKILL.md §8): lo automático (etiquetas de la ingesta) no se pinta en cada fila; se ve en el detalle y como filtro; ningún chip o insignia cambia el alto de su fila | La ingesta viva etiqueta casi todo: en cada fila sería ruido repetido y movería lo de abajo |
| 2026-11-30 | Buzón global (`InboxSheet`) con pila de recibos deslizable, notas full-bleed con `Deshacer` (2.8s) y `YMark` animado al llegar a cero, en vez de una 5ta pestaña o lista de cajas | Evita recargar la barra móvil, evita clones de Movimientos y quita el miedo a que los correos ya movieron saldo |
| 2026-12-01 | Cabecera móvil de Inicio (1A): una fila con el Ícono de app oficial (`#1F4BFF` + `Y` blanca en claro, `#0E0E10` + `#7C9BFF` en oscuro) ejecutando el `brote` canónico de dos hojas al abrir antes de quedar estático + saludo + búsqueda + buzón, ocultando tema, fecha y avatar móvil; `Tabs` móviles (2A) con `shrink-0`, rail full-bleed con fade derecho y `Correos` corto | Libera altura arriba manteniendo peso visual equilibrado, alinea el lockup/brote/favicon/PWA 1:1 con `Logo · la Y pulida`, y evita que las pestañas colapsen entre sí |
| 2026-12-02 | La tarjeta completa (`YCard`) vive donde es protagonista (Inicio, Cuentas, Archivadas, Ajustes Hero, Onboarding); en listas densas como el Buscador va una seña plana de color, y en el comprobante puntual iba una mini-tarjeta (**cambiado el 2026-12-15: ahí va la tarjeta completa con su recibo**) | Evita fatiga visual por repetir tarjetas decoradas en todas las listas, manteniendo la identidad en el comprobante |
| 2026-11 | Portada en **escenas** con el lenguaje visual de la app, frases cortas, tarjetas con curvas | La primera versión era sosa |
| 2026-12-14 | Retirar la forma `hojas` (el logo repetido como patrón) de todas las tarjetas; un valor viejo se pinta con `curve` | El dueño la descartó: no concuerda con la identidad de YBank y no es atractiva |
| 2026-12-14 | **El talón perforado se queda en las fichas de Ideas y Taller** (agujeros por etapa, muescas, línea punteada y "talón cortado"). Se retira la barra de cinco segmentos del #301 | La barra salió de un malentendido: lo que el dueño descartó fue la forma `hojas` de las tarjetas. La ficha es un boleto y avanza perforándose |
| 2026-12-15 | **"Tu tarjeta y su recibo"** para todos los movimientos: se abren como recibo bajo la tarjeta completa, no como formulario ni como "Detalle del movimiento". Gasto sale por debajo, ingreso entra por arriba, traspaso y pago van de una tarjeta a otra. El monto se corrige sobre el papel con "Deshacer" (en traspasos y pagos, en el formulario). En escritorio es un panel derecho, como el Buzón | "Una idea digna de YBank": sigue el concepto y no es genérica. Es el recibo del Buzón, así que habla con el resto de la app |
| 2026-12-15 | Descartados para el detalle: el modal con título, línea y botón ("un modal básico de una aplicación más") y el **talonario** con días que se perforan | El talonario se veía bien, pero solo servía para lo que se repite y usaba el agujero para "saltado", cuando en Ideas significa "cumplido" |
| 2026-12-15 | **La ola al aceptar un recibo del Buzón**, en cada uno: la pantalla nueva (la tarjeta con su recibo y su color de fondo) sube como tinta sobre la de antes, igual que el cambio de tema, en 0.9 s y con **un solo borde**. Sale cuando ya se guardó (en los del banco, al guardar el formulario); "Deshacer" baja el agua. No hay ola al abrir, saltar, corregir un monto, si falla ni con movimiento reducido | La persona hizo algo y su tarjeta responde. Descartados: una franja más oscura en la cresta ("no se ve bien") y apagar la tarjeta a gris, que ya significa cuenta archivada |
| 2026-12-14 | **Una ficha de Ideas no cambia de tamaño** al voltearla ni al pasar a otra: las notas se desplazan dentro; si algo no cabe, crece hacia abajo. Cambiar de ficha desliza, voltear gira y abrir no anima nada | En el teléfono la pantalla subía y bajaba en cada toque |
| 2026-12-14 | **Las notas de Ideas son papelitos** (YBank amarillo, la persona rosado), con el mismo papel y la misma tinta en claro y en oscuro | Antes las notas iban pegadas y no se sabía quién hablaba |
| 2026-12-14 | **Cada etapa de una ficha tiene su color** en el sello y en el agujero actual (Recibida gris, En estudio ámbar, Planeada morado, Construyendo turquesa, En YBank azul primario, Descartada rojo). Bajo los agujeros va solo la etapa actual, a la derecha. La lima queda solo en la etiqueta del logro | Cinco nombres no caben en un teléfono, y la lima en toda la ficha le quitaba valor al logro |
| 2026-12-14 | **Sin rótulos que repiten lo que ya se ve** ("FICHA · MEJORA", "TU FICHA · fecha"): el tipo lo dice el color de la franja, y el texto queda solo para lectores de pantalla | El dueño lo señaló como patrón de IA |
| 2026-12-20 | **En Cuentas, el teléfono muestra el mes como Inicio**: el mes de título, Salió y Entró (cada cifra filtra sus movimientos, como las filas de la libreta), la barra contra todo el mes pasado con su marca a esta fecha y una línea; los traspasos siguen en su fila aparte porque no son ingreso ni gasto. Sin "Ver mes": la lista de movimientos está justo debajo. Tableta y escritorio conservan la libreta con el resultado del saldo | Maqueta de Cuentas aprobada (19 dic) y cambio de base elegido por el dueño (20 dic, `prev_same_day_spend`). Hasta que la migración esté en la base, la barra no aparece: sin la cifra del mes pasado a esta fecha no se inventa la marca |
| 2026-12-20 | **Salió y Entró van a 20 px, cada cifra en una línea**: dos escalones por debajo del total (28 px en el teléfono), sin partir "DOP" del número; lado a lado mientras quepan y Entró debajo de Salió cuando no | En el teléfono del dueño, a 32 px "DOP" quedaba arriba de la cifra y 108,306.14 se salía de la pantalla; el bloque le ganaba al total que manda en Inicio |
| 2026-12-20 | **Inicio en el teléfono ya no tiene la fila «Por revisar» bajo las tarjetas**: el botón del buzón de la cabecera, con su contador, es la única entrada; tableta y escritorio siguen con la lista | El dueño la vio redundante: decía dos veces lo mismo que el contador del buzón, justo debajo |
| 2026-12-20 | **Cada color de la tarjeta se elige en Muestras o Libre, en el mismo sitio**: un interruptor por color (dos en degradado); Libre cambia las doce muestras por un campo de intensidad y claridad con la barra de tono parada al lado, del mismo alto, y crece desde la muestra elegida en 200 ms; Libre sigue siendo el logro de siempre, con candado y lo que falta mientras no se gana. Se van los deslizadores y el código hex | El dueño pidió un selector como el de los editores de imágenes y quitar el hex. Mismo alto para que la hoja no salte; crecer desde el color que había para que el cambio no sea brusco; el campo no llega al neón ni al blanco o negro puros, para que toda tarjeta siga leyéndose (regla del 2026-12-17) |
| 2026-12-20 | **Una tarjeta pasada de su límite lo dice con palabras**: «Pasaste el límite por» en una etiqueta ámbar con tinta oscura, y la cifra sin signo, en vez de «Disponible ≈ - DOP …» | Un disponible negativo obligaba a pensar. La etiqueta en vez de texto ámbar suelto porque el ámbar no se lee sobre coral, turquesa ni las tarjetas claras; la etiqueta se lee sobre cualquier color de tarjeta |
| 2026-12-19 | **En el Inicio del teléfono el mes va justo debajo de las tarjetas y el ahorro al final**: el bloque se titula con el mes y muestra lo que salió y lo que entró, la barra del mes con la marca del mes pasado a esta fecha y una sola línea ("A esta fecha de noviembre llevabas…"); el reparto por categorías queda en tableta y escritorio y en Movimientos. Orden en el teléfono: tarjetas, mes, Actividad reciente, Ahorro del mes. Tableta y escritorio no cambian | Maqueta aprobada por el dueño: la pregunta del teléfono es "¿cómo voy este mes?", y el ahorro se lee mejor después de ver los movimientos. El orden se hace con CSS (las columnas se abren con display: contents y el ahorro va con order) para no tocar el escritorio; el lector de pantalla lee el ahorro antes que el mes |
| 2026-12-19 | **En el Inicio del teléfono las tarjetas van solas**: sin la fila "Tus tarjetas", "Nueva" y "Ver todas", y sin la estrella de favorita en la tarjeta (Nueva y la favorita viven en Cuentas, que ya tiene pestaña). Las tarjetas de atrás van rectas, sin giro, en Inicio y en Cuentas. Debajo se quedan las rayitas de hoy, no una línea con "1 de N" | Auditoría de dirección de arte: el carrusel tenía muchas cosas encima. Aprobado sobre maqueta; el dueño pidió conservar las rayitas |
| 2026-12-19 | **Cuentas tiene pestaña en la barra del teléfono**: Inicio, Cuentas, Movimientos y Ajustes, en el orden de la barra lateral, y la barra marca Cuentas cuando estás ahí. El resaltado deja 6 px de aire por los cuatro lados dentro de la barra y sus esquinas son las de la barra menos ese aire (16 − 6 = 10 px) | Auditoría de dirección de arte: en Cuentas la barra marcaba Inicio, y el resaltado parecía chocar con el borde de la barra. Aprobado sobre maqueta |
| 2026-12-14 | **Cuentas y Ajustes se llaman igual en todos los tamaños**, también en la barra móvil | La misma sección tenía otro nombre en el teléfono |
| 2026-12-14 | La forma por defecto de una tarjeta sigue su tipo de cuenta (ahorro `curve`, corriente `lines`, crédito `geo`, efectivo `dots`) y la pestaña activa de la barra inferior lleva una marca en el color de la tarjeta en foco | Plan de mejoras UI/UX, paso 11 (B1, B2): tres cuentas nuevas de tipos distintos ya no se ven iguales, y la tarjeta activa también tiñe la navegación |
| 2026-11 | Dejar `hojas` como forma por defecto en la app → `curve` (respetando las elegidas) | El patrón de logos recarga |
| 2026-11 | Fuentes autoalojadas | Los builds fallaban al descargarlas |

## Tarjetas de crédito (doc 09, T4)

| Fecha | Decisión | Por qué |
|---|---|---|
| 2026-11-28 | Bimoneda = **una** tarjeta en la UI (dos cuentas enlazadas por debajo) | La persona tiene un plástico |
| 2026-11-28 | "Disponible ≈" (con tasa); saldo a favor aparte, nunca como disponible | Caso real: un sobrepago se mostró como disponible |
| 2026-11-28 | El pago mínimo **no se calcula**: lo anota la persona o llega por correo | Cada banco lo calcula a su manera |
| 2026-11-28 | Pagos US$ desde pesos: la app propone la tasa y **se puede corregir** | La exacta está en el comprobante |
| 2026-11-28 | Pago en efectivo en sucursal: sin comisión DGII | Guía 21 de la DGII |
| 2026-11-29 | T4 en 4 PRs: T4a una tarjeta + cara · T4b próximo pago, Pagar, Registrar corte · T4c formulario de movimientos · T4d crear/editar/enlazar | Revisables y usables por separado |
| 2026-11-29 | **Un botón "Pagar"** con hoja (Mínimo / Al corte / Todo), no tres botones | Menos decisiones a la vista; se ve el monto antes de confirmar |
| 2026-11-29 | La hoja Pagar abre en **"Al corte"** | Es lo que evita intereses; "más profesional" |
| 2026-11-29 | Enlazar dos tarjetas existentes (C4) entra en T4d | Amigos que ya las crearon por separado |
| 2026-11-29 | La salud de crédito y la barra "Usado" cuentan la deuda en dólares (`credit_card_summary`) | Coherencia con la cara de la tarjeta |

## Proceso

| Fecha | Decisión |
|---|---|
| 2026-11 | Escenarios BDD por pantalla (con excepciones) y aprobación **antes** del código; luego TDD |
| 2026-11 | La comodidad de la persona es la prioridad |
| 2026-11 | No correr toda la suite E2E en cada iteración: specs afectados; la suite completa en CI |
| 2026-12-07 | **E2E por IDs estables** (SKILL.md §4): `data-testid` en inglés y kebab-case; nunca clases ni estructura del DOM; los textos solo cuando son el requisito. Nació del spec 55, que falló por un "≈" |
| 2026-12-08 | **Pantallas grandes por componentes** (SKILL.md §4): mapa de componentes con su pregunta y su orden, aprobado antes de maquetar; cada componente con su ciclo completo y su PR; maqueta siempre dentro de la página real; examen final sobre la pantalla entera. Nació con Cuentas: demasiado grande para un solo PR |
| 2026-12-02 | **Análisis desde el rol obligatorio** antes de cualquier maqueta (SKILL.md §4): meta, concepto, objeto, materia, causa, frecuencia, alcance y fracaso. Nació de la ola de reactivación: se eligió la fórmula antes que el agua, y el dueño tuvo que hacer las preguntas |
| 2026-12-01 | **Examen de director de arte obligatorio** (SKILL.md §4) en todo cambio de UI: dos veces (al plantear y sobre capturas reales, incluidas móvil y oscuro) y escrito en el PR. Pasar los anti-patrones no basta. Nació de una autocrítica: "Cuentas archivadas" pasaba §8 pero era una lista genérica, "Ver correo" repetía enlaces azules y abría una capa sobre otra, y nada se había revisado en móvil |
| 2026-12-04 | **Maqueta fiel verificada antes de autorización** (SKILL.md §4): toda pantalla nueva, flujo o rediseño lleva primero maqueta HTML fiel a los componentes reales (cero atajos de prototipo dentro de la UI), verificada visualmente por el agente en escritorio claro, móvil 390 px y oscuro con examen de 12 puntos *antes* de presentarla; el código empieza solo tras autorización explícita del dueño | Evita enseñar prototipos con cajas extra, `<select>` crudos o desbordes en 390 px que no representan la app final |
