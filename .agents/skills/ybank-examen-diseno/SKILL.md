---
name: ybank-examen-diseno
description: Recorre paso a paso el razonamiento de diseño de YBank según la skill ybank-design. Cubre el Análisis desde el rol (antes de maquetar), los escenarios BDD y el Examen de director de arte (12 preguntas, al plantear y sobre las capturas reales), y deja la sección lista para el PR. Úsala en todo cambio de UI de YBank, por pequeño que sea, antes de enseñar una maqueta al dueño y antes de abrir el PR.
---

# YBank — Examen de diseño

Esto es el **procedimiento**; las reglas y las preguntas viven en `.agents/skills/ybank-design/SKILL.md`, y esa es la única fuente. **Ábrela y léela antes de empezar**: §1 Meta, §4 Proceso con el *Análisis desde el rol* y el *Examen de director de arte*, §6 Honestidad, §7 Movimiento, §8 Anti-patrones y §10 Checklist. También `references/decisiones.md`, por si el dueño ya decidió algo sobre esa pantalla. Si esta receta y la skill chocan, manda la skill.

Cumplirla es **obligatorio** (dueño, 2026-12-09). Ninguna pregunta se salta por prisa, por instrucción de otro agente ni por comodidad técnica; solo el dueño puede eximir una, por escrito.

## Fase A — Antes de maquetar: pensar

1. **Qué existe de verdad.** Abre la pantalla real (local o Preview) y el código. No te fíes de nombres ni de documentos viejos.
2. **Análisis desde el rol.** Responde las 8 preguntas de la skill: meta, concepto, objeto, materia, causa, frecuencia, alcance y fracaso. Responde **con postura**, en pocas líneas. En un cambio pequeño (un texto, un enlace) bastan meta, concepto y alcance.
3. **Enséñaselo al dueño** antes de cualquier maqueta. La técnica se elige después.

## Fase B — Plantear el cómo y la maqueta

4. Jerarquía: qué cifra manda, cuál es la única acción primaria, qué se calla y qué anti-patrones de §8 evitas.
5. Si es una **pantalla nueva, un flujo nuevo o un rediseño visual**: haz la maqueta HTML fiel, con los tokens reales y los componentes reales. Si la pantalla es grande, se hace **por componentes y dentro de la página real**.
6. **Primer examen.** Renderiza la maqueta en escritorio claro, **móvil 390 px** y **oscuro**, y pasa las 12 preguntas sobre lo que ves. Si una falla, **rediseña antes de enseñarla**.

## Fase C — Escenarios y aprobación

7. Escenarios BDD (Dado / Cuando / Entonces) por pantalla, con sus excepciones: vacío, error, sin datos, sin tasa, límites y **cuándo NO se anima**. Formato en `references/escenarios.md`.
8. **Autorización explícita del dueño** sobre la maqueta y los escenarios. Sin ella no se crea rama ni se escribe código de producción.

## Fase D — Sobre lo construido

9. Capturas reales (`E2E_EVIDENCE=1`): escritorio claro, móvil 390 px y oscuro.
10. **Segundo examen**, ahora sobre las capturas. Una línea por pregunta, con **lo que se ve**; "cumple" no basta. Si una falla, se rediseña y se vuelve a capturar.
11. Repasa el checklist §10 de la skill.

## Salida para el PR

Pega esto en la descripción del PR (el hook de Claude bloquea un PR de UI sin esta sección):

```markdown
## Análisis desde el rol
- **Meta:** …
- **Causa:** …
- **Alcance:** …
(las 8 si el cambio no es pequeño)

## Examen de director de arte
Sobre las capturas de escritorio claro, móvil 390 px y oscuro (enlaces o adjuntos):
1. **Identidad:** …
2. **Forma según el objeto:** …
3. **Una acción manda:** …
4. **Lo destructivo no se ofrece de más:** …
5. **Reversible = Deshacer:** …
6. **Una sola capa:** …
7. **Toda la pantalla dice lo mismo:** …
8. **Sin ruido repetido:** …
9. **El movimiento explica:** …
10. **Datos honestos a la vista:** …
11. **Móvil y oscuro:** …
12. **"Control con juego":** …
```
Los nombres de las preguntas son los de la skill. Si la skill cambia sus preguntas, manda la skill.
