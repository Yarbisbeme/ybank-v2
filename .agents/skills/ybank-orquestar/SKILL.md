---
name: ybank-orquestar
description: Receta para que el agente principal (Opus) reparta un trabajo de YBank entre agentes más baratos en paralelo (ybank-explorador en Haiku, ybank-obrero en Sonnet, ybank-verificador en Haiku), cada uno con su contrato y su worktree, y revise antes de cualquier PR. Dice cuándo NO paralelizar. Úsala cuando un trabajo se pueda partir en tareas independientes y verificables, o cuando el dueño pida orquestar.
---

# Orquestar en YBank

El paralelo **ahorra tiempo, no consumo**: cada agente empieza desde cero y relee contexto. Los modelos baratos solo ahorran si aciertan a la primera. Por eso se orquesta solo lo que cumple las tres condiciones, y Opus sigue siendo el responsable de todo lo que sale.

## 1. ¿Se paraleliza? (las tres, o no)
- **Independiente:** las tareas no tocan los mismos archivos (ni `es.json`/`en.json`, ni la misma migración, ni el mismo spec).
- **Especificable:** se puede escribir qué archivos, qué hacer y cuándo está terminado sin decidir diseño, producto ni reglas de dinero.
- **Verificable por máquina:** typecheck, test, lint, prueba SQL o spec E2E dicen si está bien.

**Nunca se delega** (lo hace Opus): diseño o cambio de pantalla y su Examen de director de arte; migraciones que tocan saldos, RLS o funciones de dinero; decisiones de producto; cualquier cosa que necesite al dueño. Con dos tareas o menos, normalmente no vale la pena: hazlas tú.

## 2. Qué modelo
| Trabajo | Agente |
|---|---|
| Buscar, inventariar, leer logs del CI | `ybank-explorador` (Haiku) |
| Implementar una tarea acotada | `ybank-obrero` (Sonnet) |
| Correr checks sobre un worktree | `ybank-verificador` (Haiku) |
| Partir, contratar, revisar, examen de diseño, PR | Opus (tú) |

## 3. El contrato de cada tarea
Escríbelo completo en el prompt del obrero; él no tiene tu contexto.

```
Tarea: <id corto, ej. T1-bhd-fixtures>
Worktree: E:/Yarbis/Personal/NextJs/ybank-v2-<id>  (rama <tipo>/<id>, desde origin/dev)
Skill a leer: ybank-backend | ybank-design
Objetivo: <qué y por qué, 2-4 líneas>
Archivos permitidos: <lista exacta o globs estrechos>
Terminado cuando: <criterios comprobables>
Checks: typecheck, test, lint + <test:sql | spec e2e/… con E2E_PORT=33xx E2E_NAMESPACE=<id>>
Prohibido: push, PR, tocar otros archivos, decidir diseño/producto
```

## 4. Pasos
1. **Partir** el trabajo y comprobar las tres condiciones. Si hace falta, primero un `ybank-explorador` para el inventario.
   - **Código al día:** la copia principal puede ir muy atrasada respecto a `dev` (en el piloto del 2026-12-09 iba 178 commits atrás y el explorador reportó como huecos cosas ya hechas). Dale al explorador una ruta a un worktree recién creado desde `origin/dev`, o pídele que lea con `git show origin/dev:<ruta>` / `git ls-tree origin/dev`.
   - **Verifica el inventario** antes de contratar: comprueba tú, contra `origin/dev`, cada hueco que vayas a convertir en tarea.
2. **Tablero:** anota cada tarea en `../ybank-buzon/tablero.md` (agente "Claude Code (obrero Sonnet)", rama, archivos) antes de lanzarla.
3. **Worktrees:** créalos tú, uno por tarea: `git worktree add ../ybank-v2-<id> -b <rama> origin/dev`. Asigna un `E2E_PORT` distinto a cada uno (3310, 3320, 3330…).
4. **Lanzar** los obreros en paralelo (un mensaje con varias llamadas al agente `ybank-obrero`), cada uno con su contrato.
5. **Verificar:** por cada reporte, lanza un `ybank-verificador` sobre su worktree. No te fíes del ✅ del obrero.
6. **Si falla:** un reintento al obrero con el error exacto. Si vuelve a fallar, lo terminas tú (Opus). Anota el fallo en el registro (paso 8).
7. **Revisar tú** el diff de cada tarea (reglas de AGENTS.md, sin datos reales, sin `any`, comentarios que explican el porqué). Después sigue `ybank-pre-pr` para cada PR, o junta tareas afines en un PR si el dueño lo prefiere. Nunca fusiones.
8. **Registrar** en `../ybank-buzon/orquestacion-registro.md` una fila por trabajo orquestado: fecha, trabajo, nº de tareas, modelos, cuántas pasaron a la primera, reintentos, cuántas terminó Opus, tiempo aproximado, y si valió la pena frente a hacerlo solo con Opus. Con esos datos se decide si se sigue usando.
9. **Limpiar:** borra las filas del tablero al terminar y los worktrees ya fusionados.

## 5. Cuidados
- Supabase local es uno solo: nada de `db reset` mientras corren obreros; cada uno con su `E2E_NAMESPACE`.
- Un obrero que dice "pasa" sin salida de comando no cuenta como verificado.
- Si dos tareas resultan tocar el mismo archivo, para una y hazlas en serie.
