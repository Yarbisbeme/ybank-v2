# Decisiones del dueño (backend)

Tomadas y vigentes. No se vuelven a discutir salvo que él lo pida. Si se toma una nueva, se anota aquí con fecha.

| Fecha | Decisión |
|---|---|
| 2026-11 | **Costo $0.** Supabase Free, Vercel Hobby, Cloudflare, GitHub Actions. Sin n8n ni servicios pagos. |
| 2026-11 | **Supabase es el backend**, sin servidor propio; la lógica de negocio en Postgres, no en los clientes (doc 04). |
| 2026-11 | **Ingesta por reenvío de correo**, no por la API de Gmail (scopes restringidos: auditoría anual paga o tokens que vencen a los 7 días; doc 01 §B). |
| 2026-11-30 | **Sin tasa de cambio inventada.** Sin una tasa real reciente no se convierte: se muestra cada moneda aparte o se pide la del comprobante. |
| 2026-11-30 | **Ingesta en staging.** El *catch-all* de Cloudflare apunta a staging. Desde 2026-12-01 solo el alias de producción del dueño va al Worker de producción (regla propia). No proponer cambiar el *catch-all* hasta que él lo pida. |
| 2026-11-30 | **Apodos de cuentas propias** con el patrón "nombre + banco" ("cliente apap"): se **propone**, no se crea (§5.6). |
| 2026-12-01 | **Cada pendiente se confirma por separado.** Lo aprendido (dígitos, apodos) vale solo para correos nuevos (§5.4). |
| 2026-12-01 | **Reenvíos a mano siempre a revisión** (`forwarded_email`); nunca se registran solos. |
| 2026-12-01 | **Origen de cada movimiento** visible para distinguir lo escrito por la persona de lo registrado desde un correo (`transactions.origin`). |
| 2026-12-01 | **Transferencias sin destino** (ACH "a terceros"): esperan en la bandeja; la entrada en otra cuenta propia se sugiere como la misma transferencia; nunca un ingreso duplicado ni un impuesto que no corresponde (§5.9). |
| 2026-12-01 | **Claves fijas** en categorías del sistema (`categories.key`) para traducir; las de cada persona se muestran tal cual. |
| 2026-12-02 | **El impuesto no lo edita el usuario.** Lo deciden el correo del banco o `tax_rules`; si el banco cobró distinto, se corrige la regla o el parser. No proponer un ajuste manual del impuesto (doc 03 §3.3). |
| siempre | **Producción solo con autorización** explícita del dueño para cada cambio, midiendo antes y después. **Nunca montos de producción** en PRs, commits o docs: solo conteos. |
| siempre | **Hablarle en español claro** (sin jerga); código, commits y PRs en inglés. |
