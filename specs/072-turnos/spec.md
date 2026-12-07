# 072 — Turnos de consultorio por WhatsApp

Estado: en curso · Repo: GudLime/gudlime-crm-service (núcleo) · Primer cliente: consultorio del Dr. Azize (dos profesionales, una sede, solo particular)

## Qué

Un consultorio con varios profesionales toma turnos por WhatsApp. El cerebro
(Nea) consulta la disponibilidad de cada profesional según el tipo de
consulta y reserva. La secretaria ve los turnos del día por profesional, marca
Asistió o Ausente, carga turnos a mano (los que entran por teléfono) y bloquea
horarios.

Es lo que 071 hizo para restaurantes, con profesionales en vez de mesas: el
turno es la oportunidad renombrada, como la reserva.

## Decisiones (2 de diciembre de 2026)

- **Módulo nuevo detrás de la bandera `TURNOS`**, apagado por defecto, con la
  migración aplicada siempre y la superficie en 404 sin la bandera. No se
  tocan la Agenda (`AGENDA`, en producción con un cliente) ni Reservas
  (`RESERVAS`).
- **Se reusa lo genérico sin modificarlo**: `src/lib/time/slots`, el reparto
  de huecos (`armarHuecos`) y el contrato del cerebro (`docs/openapi.json`).
- **El turno es 1 a 1 con su oportunidad.** Nace en `reservo` (que el cliente
  llama «Turno confirmado»); si el contacto ya tenía una oportunidad abierta
  sin turno (Recibido, Conoce información), se confirma esa. Los cambios de
  estado pasan por `cambiarEstadoOportunidad`. Ocupan horario los turnos en
  `reservo` y `compro` (Asistió); `no_calificado` (Ausente) y `perdido`
  (Canceló) lo liberan. La ocupación se calcula, no se guarda.
- **Los profesionales son una tabla propia**, no usuarios del CRM.
- **Una sede por instancia** (la dirección va en los ajustes).

## Modelo de datos (`src/lib/db/turnos-tables.ts`, migración `0075_turnos`)

- `turno_ajustes` (una fila por organización): zona horaria, anticipación en
  días, aviso mínimo en minutos, paso de la grilla, dirección, cómo llegar,
  coberturas, edades, política de cancelación.
- `turno_profesional`: nombre, especialidad, horario semanal (el formato de
  `calendar_settings.weekly_hours`), activo, orden.
- `turno_tipo`: nombre, duración, honorario en centavos (opcional), si es el
  tipo por defecto, profesionales que lo dan (vacío = todos), orden.
- `turno_bloqueo`: profesional (null = todo el consultorio), desde, hasta, motivo.
- `turno`: oportunidad (única), contacto, conversación, profesional, tipo,
  inicio (UTC), duración capturada, nombre del paciente, canal, `is_test`,
  notas administrativas.
- `turno_ofrecido`: la oferta por conversación con profesional y tipo. Sin
  fila acá, el cerebro no reserva.

## Disponibilidad

Para un profesional y un tipo: se recorre su horario semanal con el paso de
la grilla. Un inicio vale si el turno completo entra en una franja, no se
solapa con turnos que ocupan ni con bloqueos (suyos o del consultorio),
respeta el aviso mínimo y cae dentro de la anticipación. Función pura en
`src/lib/turnos.ts`, con tests.

**Anti doble turno**: la toma va en una transacción con
`pg_advisory_xact_lock` por profesional y día, y vuelve a validar adentro. Si
se ocupó en el medio: 409 `slot_taken` con alternativas frescas.

## El cerebro

Con `TURNOS` encendida, `GET /api/bot/availability` y `POST /api/bot/bookings`
vienen a este módulo (precedencia `TURNOS` > `RESERVAS` > `AGENDA`) con el
mismo contrato. Mover un turno por el bot: 409 `derivar`.

De la ficha:

- `profesional`: si lo dice, solo ese profesional (se compara sin tildes,
  mayúsculas ni títulos como «Dr.»). Si no, y hay uno solo activo, ese. Si
  hay varios, los de todos, con el nombre en la etiqueta; si dos tienen libre
  el mismo instante se ofrece uno solo (el de menos turnos ese día, después
  el orden), para que cada `startUtc` ofrecido apunte a un único profesional.
  Un nombre que no coincide con ninguno: 409 `derivar`.
- `tipo_consulta`: primera consulta o control (sin tildes ni mayúsculas;
  «primera vez» vale). Sin el dato, el tipo por defecto.
- `nombre`: el del paciente; si no, el del contacto.

El CRM suma reglas a las instrucciones (guardar esas claves antes de
consultar, no preguntar síntomas, urgencia a la guardia) y un bloque de
conocimiento con una línea autocontenida por dato. Un dato vacío no escribe
su línea.

## Pantallas

- **Turnos** (`/turnos`): el día por profesional, con paciente, tipo, hora y
  teléfono; ventana del turno con Asistió, Ausente, Canceló y Reprogramar;
  alta manual con el buscador de contactos; bloqueos; otro día.
- **Ajustes → Turnos**: ajustes, profesionales con su horario y tipos.
- Menú: «Turnos» solo con la bandera.

## Datos sensibles

Ley 25.326: el turno no guarda motivos clínicos (las notas son
administrativas) y el agente no pregunta síntomas. Una conversación de prueba
nunca ocupa horario real.

## Fuera de alcance

Recordatorios por plantilla, varias sedes, obras sociales, cobros, historia
clínica, calendarios externos, el enlace «Agendar».

## Hecho cuando

Gate técnico en verde, tests de la disponibilidad pura y
`scripts/e2e-turnos.mjs` en verde contra la app con mocks (ver tareas).

## v11 — La agenda en grilla (diciembre 2026)

Pedido por la recepción del consultorio Dr. Azize, con el prototipo aprobado
(pantallas 03, 04 y 04b).

- **Vistas**: Día (una columna por profesional con su color, gris fuera de
  horario, huecos libres, bloqueos rayados y turnos en su lugar), Semana (lunes
  a viernes, una subcolumna por profesional), Mes (turnos dados sobre lugares,
  libres y los de primera vez, feriados) y Lista (la vista de antes). La vista
  y la fecha van en la dirección.
- **Como en Google Calendar**: clic en un turno, su detalle; clic en un hueco,
  un turno con la duración del tipo; clic y arrastre (sobre huecos o turnos
  dados), un rango para un turno, un sobreturno o un bloqueo.
- **Detalle**: Confirmar (Preagenda), Asistió, Ausente, Deshacer, Reprogramar y
  Cancelar turno, por `PATCH /api/turnos/[id]/estado`. Deshacer no vuelve a
  ocupar un horario que ya se dio.
- **Próximo turno libre** (`/api/turnos/proximos`): tres huecos por tipo, con
  un profesional o con cualquiera, sin aviso mínimo y hasta 98 días.
- **Horarios fijos** (`turno_profesional.grilla`): por día, cada uno con hora,
  duración y los tipos que admite. Un día con horarios fijos manda sobre sus
  franjas: un turno empieza en uno que admita el tipo y cae entero dentro de
  horarios fijos seguidos. **Paso propio** (`turno_profesional.paso_minutos`).
- **Duración por profesional** (`turno_tipo.duraciones`): un solo «Control»
  que dura 15 con uno y 30 con otro; el agente lee las dos.
- **Sobreturno** (`turno.sobreturno`): no ocupa horario ni lo pide libre.
- **Preagenda** (`turno_ajustes.agente_en_preagenda`): lo que reserva el agente
  entra en `visito` y el equipo lo confirma; el agente avisa al paciente que
  falta la confirmación.
- **Origen** del turno manual: `oportunidad.origen` (Ajustes → Orígenes).

Migración `0079_turnos_agenda`. Hecho cuando `scripts/e2e-agenda.mjs` y
`scripts/e2e-turnos.mjs` están en verde contra la app.

