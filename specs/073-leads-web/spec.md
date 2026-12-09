# 073 — Leads de la web y conversiones para Google Ads

Primer cliente: el consultorio de los Dres. Azize (drazize.com.ar). Reemplaza la
planilla «LEADS WEB» y su carga de conversiones offline.

## Qué resuelve

- **Origen correcto sin tocar nada.** El formulario del sitio (nombre y apellido
  antes de abrir WhatsApp o llamar) manda al CRM el mismo registro que mandaba a
  la planilla: código `AZ-XXXXXX`, gclid/gbraid/wbraid, campaña, palabra clave,
  botón, zona y el origen calculado en el navegador. El mensaje de WhatsApp
  lleva el código: «…vengo de la página web (ref. AZ-XXXXXX)».
- **El chat queda atado al registro.** Por el código; si la persona lo borró,
  por el nombre del «Hola, soy …» entre los registros de WhatsApp de las últimas
  6 horas; si el mensaje es de la web y no hay registro, la oportunidad queda en
  «Página Web». La oportunidad toma el origen del registro si no tenía:
  anuncio → Google Ads, Perfil de Empresa → Google Maps (o Google), orgánico,
  directo u otro sitio → Página Web, redes → Instagram o Facebook.
- **Llamadas.** Quien elige llamar desde la web queda como registro de
  llamada. Al cargar un turno a mano, el CRM sugiere las llamadas con ese nombre
  de los últimos 14 días; si la recepción elige una, el turno queda atado.
- **Conversiones por etapa.** De cada lead atado se guarda, una sola vez, cada
  etapa que alcanza: Recibido, Conoce información, Preagenda, Confirmado (con el
  valor de la consulta con ese doctor) y Asiste (con el importe cobrado).
- **Archivo para Google Ads.** `GET /api/leads-web/conversiones.csv`, con
  usuario y contraseña (Basic). Plantilla «Conversions from clicks»: zona en la
  primera fila, hora de pared, Order ID `<código>-<ETAPA>` para el dedup de
  Google. Solo leads con gclid y clic de los últimos 90 días. Google Ads lo lee
  una vez por día (Cargas → Programaciones, fuente HTTPS).

## Decisiones (9/12/2026)

- Archivo que lee Google y no la API: sin token de desarrollador ni claves de
  Google en el CRM, el mismo mecanismo que usaba la planilla.
- Optimiza con **Confirmado** (principal en Google Ads); Asiste, Preagenda,
  Conoce información y Recibido van como secundarias. Más adelante, con más
  volumen, Asiste con valor pasa a principal. Eso se cambia en Google Ads; acá
  solo se eligen nombres y cuáles se publican.
- Código en el mensaje, con respaldo por nombre y hora.
- Las llamadas entran al elegirlas al cargar el turno.
- **Si chocan dos orígenes, gana Google Ads** (`origenQueQueda` en `src/lib/leads-web.ts`):
  pisa a Página Web, Meta Ads o el que eligió la recepción; ningún otro pisa a
  Google Ads. Vale para el vínculo del chat, el registro repetido con clic, el
  alta de turno y los leads por API.
- La planilla sigue recibiendo cada contacto como respaldo, aunque deje de
  actualizarse.

## Dónde va

- Bandera `LEADS_WEB` (`src/server/leads-web/flag.ts`), migración `0082_leads_web`.
- Tablas `lead_web_ajustes`, `lead_web`, `lead_web_conversion` (`src/lib/db/leads-web-tables.ts`).
- Entrada pública `POST /api/leads-web/<clave>` (text/plain como la planilla,
  sitios permitidos por Origin, 30 por IP cada 10 minutos, trampa para bots, 4 KB).
- Vínculo en la ingesta (`src/server/inbox/ingest.ts`) y en el alta de turno
  (`POST /api/turnos` con `leadWebId`); conversión en cada cambio de etapa y en
  cada oportunidad que nace (`src/server/oportunidad-historial.ts`, import dinámico).
- Ajustes → Google Ads (solo admin), tarjeta «Origen» en el panel del chat,
  sugerencia de llamadas en «Nuevo turno».

## Cómo se da por hecho

- `pnpm typecheck && pnpm lint && pnpm build && pnpm test` (tests en `tests/unit/leads-web.test.ts`).
- `node --env-file=.env scripts/e2e-leads-web.mjs`: sitio permitido y no
  permitido, clave inventada, duplicado, trampa, cuerpo roto, vínculo por
  código, por nombre, «Página Web» sin registro, chat ajeno sin origen, etapas
  con valor e importe sin duplicar, llamada atada a mano, panel, archivo con y
  sin credenciales, etapa apagada y archivo apagado.
