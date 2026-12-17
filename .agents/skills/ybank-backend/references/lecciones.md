# Lecciones aprendidas (no repetir)

## Dinero y datos

- **Incidente 2026-11-28:** una migración con `UPDATE` sobre `transactions` disparó el trigger de saldos en filas heredadas de producción (nulos) y descuadró saldos que staging no tenía. Desde entonces: el trigger es *null-safe*, se cuentan las filas heredadas antes del `db push` y se mide antes/después. Un relleno que no es dinero se hace con el trigger apagado.
- **Una tasa inventada** (60.50 fija de respaldo) mostraba totales como reales. Se quitó: sin tasa, sin conversión.
- **Reprocesar al aprender** registraba solos otros pendientes (una nómina confirmada registró un retiro de cajero sin confirmación). Lo aprendido solo vale hacia adelante.
- **Un motivo de revisión viejo** quedaba en correos ya resueltos ("error inesperado" en un registrado). Resolver limpia el motivo.
- **Emparejar de más también es perder dinero:** un Toke de otra persona (día D-1) se fundió con la transferencia propia del día D (mismo monto, misma cuenta) y la cuenta quedó por debajo de su saldo real. Emparejar exige orden en el tiempo (lo recibido no llega antes de lo enviado) y que el remitente, si se conoce, sea el usuario. Toda regla que "reutiliza" un movimiento necesita un escenario de dos movimientos distintos que **no** deben fundirse.
- **Una política `FOR ALL` deja borrar:** `accounts_owner_all` permitía `DELETE` desde la API; las FK en cascada borraban los movimientos y el trigger de saldos movía las otras cuentas. Las tablas de dinero no se borran por la API: se separan las políticas y el borrado va por una función con reglas.
- **"A terceros" no siempre es un tercero:** Scotiabank lo dice de cualquier ACH a otro banco. Sin destino, no se supone.
- **Orden no determinista** de filas guardadas en la misma sentencia rompía tests: desempate `.order('id')`.

## Privacidad

- El anonimizador se basa en reglas aproximadas: dejó pasar un beneficiario en "Destino" (valor en la fila de abajo) y dos letras del titular en un saludo "Estimado (a) …". Se detectó al revisar **antes** de subir. Siempre: revisar cada `review.txt` y comparar números contra los originales.
- Un nombre real llegó a un doc y al historial de un PR. Ejemplos siempre ficticios ("cliente apap").
- Montos de producción en el cuerpo de un PR fueron bloqueados. Solo conteos.
- Los bancos escriben el nombre del titular distinto (apellidos primero, truncado): pedir el nombre completo y aun así revisar.

## Verificar con lo real

- Un reenvío desde la app de Gmail **no trae** el bloque "Forwarded message" (solo `Fwd:` y el cuerpo); la primera versión solo cubría Gmail web. Se descubrió desplegando y reprocesando el correo real. Probar con el caso real, no solo con el sintético.
- Un E2E que "pasa" puede no reproducir el bug (una recarga completa ya refrescaba). Comprobar que el test **falla sin el arreglo**.
- El CI de `dev` puede estar rojo por otro PR: confirmar qué falla en `dev` antes de culpar al propio cambio, y vigilar el CI antes de decir "listo".
- `db push` a staging aplicó una migración de un PR que no sabía fusionado: mirar `migration list` y tomar la foto de antes.
- **`PARSER_VERSION` sin subir** (2026-12-09): el lector cambió seis veces sin pasar de `core-0.5.0`, y un correo leído por el lector viejo y por el nuevo quedó con la misma versión. Todo PR que toque `src/features/ingestion/core/banks/` o las reglas de extracción sube la versión en el mismo PR.
- **Un correo que llega antes de desplegar el lector nuevo** queda como `unknown_template` y no se relee solo: tras un release que cambie el lector, mirar en producción (solo lectura) los `unknown_template` recientes y reencolar solo esos, con autorización (`requeue_inbound_emails(ARRAY['unknown_template'], <banco>)`).

- **Fusionado no es desplegado** (2026-12-14): el cambio del Email Worker de #288 llevaba días en `dev` y `main`, pero Cloudflare seguía con la versión de noviembre. Se comprueba con `npx wrangler deployments status --config workers/email-ingest/wrangler.jsonc --env <entorno>`.
- **Un CI en verde no dice que haga falta** (#296): antes de escribir una función nueva, buscar si otra ya resuelve el caso y quién la va a usar.

## Herramientas y entorno (Windows + Git Bash)

- Los *heredoc* de shell pierden barras invertidas en regex (`\.` → `.`): escribir SQL/TS con la herramienta de archivos o un script en archivo, y verificar los bytes (`od -c`) si hay duda.
- `String.prototype.replace` interpreta `$$` en el reemplazo (`$$` → `$`): en generadores de SQL usar `split/join` o una función.
- Archivos con CRLF: los scripts de parcheo normalizan a `\n` y restauran el final de línea original.
- `pg_get_functiondef` termina en `END $function$`, no en `END $$`.
- `git stash` es compartido entre worktrees: un `apply/drop` tocó la entrada de otra sesión. No usarlo.
- PRs encadenados (base = otra rama de PR) perdieron cambios al fusionarse en otro orden: siempre hacia `dev`.
- No copiar `node_modules` entre carpetas (lento y con estado mezclado): `npm ci` en el worktree.
- Puertos E2E ocupados por otra sesión: otro `E2E_PORT`, nunca matar su servidor. La BD local es compartida: no `db reset` si otra sesión corre pruebas.
- El generador local de tipos reformatea `database.types.ts` entero: editar a mano solo lo que cambió.
