# 073 — Leads de la web y conversiones para Google Ads

Primer cliente: el consultorio de los Dres. Azize (drazize.com.ar). Reemplaza la
planilla «LEADS WEB» y su carga de conversiones offline.

## Qué resuelve

- **Origen correcto sin tocar nada.** El formulario del sitio (nombre y apellido
  antes de abrir WhatsApp o llamar) manda al CRM el mismo registro que mandaba a
  la planilla: código `AZ-XXXXXX`, gclid/gbraid/wbraid, campaña, palabra clave,
  botón, zona y el origen calculado en el navegador. Desde el 9/12 el mensaje
  de WhatsApp ya no lleva el código (el paciente no lo tiene que ver): solo
  «Hola, soy Nombre Apellido, vengo de la página web…». Si llega un mensaje
  con «(ref. AZ-XXXXXX)» (una página vieja en caché), se usa igual.
- **El chat queda atado al registro por el nombre** (`elegirLead` en
  `src/lib/leads-web.ts`), entre los registros de WhatsApp sin atar de las
  últimas 24 horas: el nombre del «Hola, soy …» sin tildes ni mayúsculas, igual
  o con un segundo nombre de más; si no se parece a ninguno, el del perfil de
  WhatsApp. Desempata el motivo del mensaje y, al final, la hora más cercana al
  mensaje. Un contacto que ya quedó atado a un registro reciente no toma otro.
  Si el mensaje es de la web y no hay registro, la oportunidad queda en
  «Página Web». La oportunidad toma el origen del registro si no tenía:
  anuncio → Google Ads, Perfil de Empresa → Google Maps (o Google), orgánico,
  directo u otro sitio → Página Web, redes → Instagram o Facebook.
- **Llamadas.** Quien elige llamar desde la web queda como registro de
  llamada. Al cargar un turno a mano, el CRM sugiere las llamadas con ese nombre
  de los últimos 14 días; si la recepción elige una, el turno queda atado.
- **Conversiones por etapa, acumulativas.** De cada lead atado se guarda, una
  sola vez, cada etapa que alcanza: Recibido, Conoce información, Preagenda,
  Confirmado (con el valor de la consulta con ese doctor) y Asiste (con el
  importe cobrado), con la hora en que entró a esa etapa. Si llega a una etapa
  salteando otras, también se guardan las anteriores con la misma hora (todo
  lead en Asiste tiene su Confirmado). Ninguna fila se borra: si después pasa a
  Cancela o No calificado, o se deshace, las que ya estaban quedan. Order ID
  fijo por lead y etapa: `-REC`, `-INFO`, `-PRE`, `-CONF`, `-ASIS`.
- **Archivo para Google Ads.** `GET /api/leads-web/conversiones.csv`, con
  usuario y contraseña (Basic). Plantilla «Conversions from clicks»: la
  primera fila son los encabezados (la conexión HTTPS nueva de Google no acepta
  «Parameters:TimeZone»), la hora con la zona adentro («2026-12-09 19:30:00-03:00»), Order ID fijo por lead y etapa para el dedup de
  Google. Solo leads con gclid, gbraid o wbraid y clic de los últimos 90 días. Google Ads lo lee
  una vez por día (Cargas → Programaciones, fuente HTTPS). Los montos van sin
  decimales cuando son enteros (100000). Al final van las columnas GBRAID y
  WBRAID: cada fila lleva uno solo de los tres identificadores (gclid, si no
  gbraid, si no wbraid) y los otros vacíos, así que también entran los clics
  que solo traen gbraid o wbraid.
- **Fila de ejemplo.** La conexión HTTPS nueva de Google Ads no deja seguir si
  el archivo no tiene al menos una fila. Ajustes → Google Ads tiene «Fila de
  ejemplo para configurar la conexión» (apagado por defecto, migración 0083):
  prendido, suma al final `TEST_CONFIGURACION_GUDLIME,Confirmado (CRM),<ayer a
  las 12:00:00-03:00>,100000,ARS,TEST-CONFIG-1,,`. No se guarda como conversión.

## Decisiones (9/12/2026)

- Archivo que lee Google y no la API: sin token de desarrollador ni claves de
  Google en el CRM, el mismo mecanismo que usaba la planilla.
- Optimiza con **Confirmado** (principal en Google Ads); Asiste, Preagenda,
  Conoce información y Recibido van como secundarias. Más adelante, con más
  volumen, Asiste con valor pasa a principal. Eso se cambia en Google Ads; acá
  solo se eligen nombres y cuáles se publican.
- Sin código visible en el mensaje: se ata por nombre y hora (9/12, a pedido
  del consultorio).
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

## Enmienda 11/12 — Google Ads gana siempre

- El vínculo registro↔chat se busca en los dos sentidos: al entrar el mensaje
  (como antes) y al entrar el registro (`vincularPendientes`), porque el
  celular a veces manda el registro después de abrir WhatsApp. También al
  importar la historia de coexistencia.
- Quien tiene un registro con clic de anuncio queda con origen Google Ads en
  todas sus oportunidades desde ese clic (`marcarGoogleAdsDelContacto`),
  incluidas las que se abren cuando vuelve a pedir turno.
- Ajustes → Google Ads: «Registros sin chat» repasa todo y lista lo que sigue
  sin atar (`POST /api/leads-web/repasar`).
