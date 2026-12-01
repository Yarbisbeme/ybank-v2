# i18n — idiomas de YBank

Diseño pensado para la web y para las futuras apps móviles: **los catálogos y las reglas son
compartidos; cada cliente solo pone su adaptador.**

| Pieza | Dónde | Quién la usa |
|---|---|---|
| Idiomas y cómo se elige uno (`LOCALES`, `resolveLocale`) | `locales.ts` (función pura, sin Next/React) | Web, móvil |
| Textos | `messages/<idioma>.json`, en **ICU MessageFormat**, con claves por área (`nav.*`, `settings.*`…) | Web (next-intl), móvil (FormatJS / i18next-icu, iOS/Android) |
| Formatos de fecha/número | `INTL_LOCALE` en `catalogs.ts` (`es` → `es-DO`, `en` → `en-US`). El dinero no cambia: `DOP 48,250.00` | Web, móvil |
| Adaptador web | `src/i18n/request.ts` + `next-intl` | Solo web |

## Reglas

- **El español (RD) es la fuente.** Toda clave nueva va primero en `es.json` y en el mismo PR en `en.json`: `catalog.test.ts` falla si a un idioma le falta una clave o si un mensaje no es ICU válido.
- **Nada de concatenar frases:** los datos variables son placeholders ICU (`"Hola, {name}"`, plurales con `{count, plural, …}`).
- **El servidor y la BD envían códigos, no frases.** Los errores de la BD traen `message = 'ybank.<clave>'`, los parámetros en `details` y el español en `hint` (ver `src/shared/supabase/errors.ts` y doc 06 §3.4). Cada cliente los traduce con su catálogo.
- **Elección del idioma:** el perfil (`profiles.language`) manda. En la web se guarda además en la cookie `YBANK_LOCALE` para que el servidor lo resuelva sin consultar. Sin elección (páginas públicas), manda el idioma del navegador, y si no, español.
- Las claves se comprueban en TypeScript (`src/i18n/next-intl.d.ts`): `t('nav.hom')` no compila.

## Por qué `next-intl`

Es la librería estándar para el App Router: funciona en componentes de servidor y de cliente, usa ICU (el mismo formato que leerán las apps móviles) y no obliga a poner el idioma en la URL. Licencia MIT. Si un día se cambia, los catálogos y `locales.ts` no se tocan.
