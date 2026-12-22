# Decisiones del dueño (backend)

Tomadas y vigentes. No se vuelven a discutir salvo que él lo pida. Si se toma una nueva, se anota aquí con fecha.

| Fecha | Decisión |
|---|---|
| 2026-11 | **Costo $0.** Supabase Free, Vercel Hobby, Cloudflare, GitHub Actions. Sin n8n ni servicios pagos. |
| 2026-11 | **Supabase es el backend**, sin servidor propio; la lógica de negocio en Postgres, no en los clientes (doc 04). |
| 2026-11 | **Ingesta por reenvío de correo**, no por la API de Gmail (scopes restringidos: auditoría anual paga o tokens que vencen a los 7 días; doc 01 §B). |
| 2026-11-30 | **Sin tasa de cambio inventada.** Sin una tasa real reciente no se convierte: se muestra cada moneda aparte o se pide la del comprobante. |
| ~~2026-11-30~~ | ~~Ingesta en staging (*catch-all* → staging).~~ **Reemplazada el 2026-12-08** (fila de abajo). |
| 2026-12-08 | **Producción es para todos; staging solo del dueño.** El *catch-all* de Cloudflare va al Worker de **producción**; una regla propia envía **solo el alias de staging del dueño** al Worker de staging. (El *catch-all* lo cambia el dueño en el dashboard: `wrangler` no acepta acción *worker* ahí.) |
| 2026-12-07 | **Producción reiniciada** a pedido del dueño: se borraron todos los usuarios y sus datos, sin backup; quedaron los datos de referencia. El dueño volvió a entrar y cargó sus datos él mismo: **no se migra nada desde staging** (confirmado 2026-12-09). |
| 2026-11-30 | **Apodos de cuentas propias** con el patrón "nombre + banco" ("cliente apap"): se **propone**, no se crea (§5.6). |
| 2026-12-01 | **Cada pendiente se confirma por separado.** Lo aprendido (dígitos, apodos) vale solo para correos nuevos (§5.4). |
| 2026-12-01 | **Reenvíos a mano siempre a revisión** (`forwarded_email`); nunca se registran solos. |
| 2026-12-01 | **Origen de cada movimiento** visible para distinguir lo escrito por la persona de lo registrado desde un correo (`transactions.origin`). |
| 2026-12-01 | **Transferencias sin destino** (ACH "a terceros"): esperan en la bandeja; la entrada en otra cuenta propia se sugiere como la misma transferencia; nunca un ingreso duplicado ni un impuesto que no corresponde (§5.9). |
| 2026-12-01 | **Claves fijas** en categorías del sistema (`categories.key`) para traducir; las de cada persona se muestran tal cual. |
| 2026-12-02 | **El impuesto no lo edita el usuario.** Lo deciden el correo del banco o `tax_rules`; si el banco cobró distinto, se corrige la regla o el parser. No proponer un ajuste manual del impuesto (doc 03 §3.3). |
| 2026-12-04 | **No guardar `.eml` de forma permanente.** En Storage (`inbound-emails`) solo se conservan los correos mientras estén pendientes en la bandeja; al confirmarlos o descartarlos se eliminan (plan Free de Supabase). |
| 2026-12-08 | **Edge Functions desplegadas por la CI** (`deploy-functions.yml`) al fusionar en `dev`/`main`; nadie las despliega a mano (un lector de banco quedó apagado hasta que alguien lo desplegó). |
| 2026-12-09 | **Corte de tarjeta sin dato = "no sabemos"**, nunca un monto supuesto ni "al día" (doc 09, K1–K9 y L1–L5). |
| 2026-12-11 | **Saldo de hoy en el estado de cuenta:** el cierre del período valida la historia; el saldo a la fecha del PDF es un dato aparte y solo ajusta la cuenta si la persona lo acepta. |
| 2026-12-13 | **Ideas y mejoras, fase 1:** la IA queda solo en columnas de la BD, sin uso; el admin vive en `app_admins` y se agrega a mano en cada entorno. |
| 2026-12-14 | **#296 descartado** (unir transferencias propias ya duplicadas): repetía lo que ya hace la importación de estados, con otras reglas y sin pantalla. |
| 2026-12-14 | **Acabados de tarjeta por logros** (`20261214100000_card_unlocks.sql`): mate siempre; metal al completar "Primeros pasos" con datos (un paso marcado a mano no cuenta); holográfico al cumplir la meta de ahorro de un mes cerrado; color libre al dejar "Por revisar" vacío tras 20 movimientos llegados por correo. Lo ganado no se quita aunque los datos cambien, y solo la BD lo otorga. |
| 2026-12-14 | **Respaldo antes de escribir en producción:** `db dump` de estructura y datos a `../ybank-respaldos/` (fuera de git), comprobado, antes de cada `db push` u otra escritura autorizada; sin respaldo completo no se escribe. Se guardan los 3 últimos (infraestructura, «Respaldo de producción»). |
| 2026-12-14 | **Las skills van en el repo** (`.agents/skills/`), compartidas por todos los agentes. Reemplaza la decisión del 2026-12-03 de ignorarlas. |
| 2026-12-15 | **El Buzón ofrece, la persona une.** Un pendiente que se parece a un movimiento (mismo monto, cuenta y lado, pocos días) se pregunta; nunca se une solo ni se crea otro sin avisar (doc 06 §5.10). |
| 2026-12-16 | **Un aviso idéntico sin número ni hora se pregunta**, no se anota ni se une solo: el banco repite correos, pero dos movimientos iguales darían el mismo correo (doc 06 §5.11). |
| 2026-12-21 | **Guardar menos de cada correo** (`20261221100000_inbound_email_retention.sql`): el texto se borra al resolverse (como ya decía la regla del 2026-12-04, que dejó restos de antes) y, a los **90 días** de resuelto, todo lo que vino del correo: asunto, remitente, lo leído, rastro y parámetros. Queda lo técnico: clave contra duplicados, estado, banco, plantilla, fechas, movimiento y motivo. El movimiento conserva su descripción. Parte de la respuesta a «¿el administrador ve mis datos?» (opciones 1 y 2 del dueño). |
| 2026-12-16 | **Un aviso parecido a algo ya anotado se pregunta antes de anotarse** (a mano, programado o importado). Solo se unen solos los traspasos propios y los pagos de tarjeta, que coinciden en las dos cuentas y el monto. Comisiones: no se toleran diferencias de monto hasta que haya un caso real (doc 06 §5.12). |
| siempre | **Producción solo con autorización** explícita del dueño para cada cambio, midiendo antes y después. **Nunca montos de producción** en PRs, commits o docs: solo conteos. |
| siempre | **Hablarle en español claro** (sin jerga); código, commits y PRs en inglés. |
