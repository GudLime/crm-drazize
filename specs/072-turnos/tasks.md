# 072 — Tareas

- [x] T1 Tablas en `src/lib/db/turnos-tables.ts`, migración `0075_turnos.sql`, prefijos de id, bandera `TURNOS` en `src/server/turnos/flag.ts` y `.env.example` (como Reservas, no se suma a `/api/health`).
- [x] T2 Lo puro en `src/lib/turnos.ts`: horario semanal, disponibilidad por profesional y tipo, lectura de la ficha (profesional, tipo), reparto entre profesionales, texto para el agente y reglas. Tests en `tests/unit/turnos.test.ts`.
- [x] T3 Servicio `src/server/turnos/servicio.ts`: configuración (leer y guardar), bloqueos, disponibilidad con la base, toma transaccional, reprogramar, turnos del día.
- [x] T4 El cerebro: `src/server/turnos/bot.ts`, precedencia en `api/bot/availability` y `api/bot/bookings`, conocimiento en `server/bot/conocimiento.ts`, reglas en `api/bot/profile`.
- [x] T5 Rutas: `/api/turnos` (alta manual), `/api/turnos/dia`, `/api/turnos/[id]` (reprogramar), `/api/turnos/configuracion`, `/api/turnos/bloqueos`, `/api/turnos/disponibilidad`.
- [x] T6 Pantallas: `/turnos` (en el menú, «Agenda»: el consultorio ya llama «Turnos» a sus oportunidades) y Ajustes → Turnos; menú y secciones de Ajustes.
- [x] T7 `scripts/e2e-turnos.mjs`: sin doctor, con doctor, duraciones distintas, carrera por el mismo hueco, no ofrecido, bloqueo, Asistió, Laboratorio, mover por el bot. Bandera apagada: 404 y la agenda igual.
- [x] T8 Gate: `pnpm typecheck && pnpm lint && pnpm build && pnpm test`.

## v11 — La agenda en grilla

- [x] T9 Migración `0079_turnos_agenda`: horarios fijos y paso por profesional, duraciones por profesional, sobreturno y Preagenda del agente.
- [x] T10 Lo puro: `celdasDelDia`, `celdasLibres`, `iniciosDelDia` con horarios fijos, `duracionCon`, texto del agente con la duración de cada uno, regla 8 de Preagenda. Tests en `tests/unit/turnos-grilla.test.ts`.
- [x] T11 Servicio y rutas: `/api/turnos/semana`, `/api/turnos/mes`, `/api/turnos/proximos`, `/api/turnos/[id]/estado`; alta con sobreturno, duración del rango y origen.
- [x] T12 Pantallas: `components/turnos/agenda*.tsx` (Día con clic y arrastre, Semana, Mes, ventanas) y Configuración → Turnos (paso propio, horarios fijos, duración con cada uno, Preagenda).
- [x] T13 `scripts/e2e-agenda.mjs` en verde y `scripts/e2e-turnos.mjs` sigue en verde.


## v11 — El prototipo completo (consultorio)

- [x] T14 Etapas y motivos por cliente: `cierresConMotivo` (solo «No calificado» pide motivo); Ausente es «Cancela» con el motivo «No asistió al turno».
- [x] T15 Rol «Gestión» (`ROL_GESTION`, `veTodo`, `withGestion`): ve y gestiona todo sin configurar la instancia; el dueño lo elige al crear la cuenta y lo cambia después.
- [x] T16 Interruptor de la IA en el menú (`menu.interruptorIa`) con «hasta mañana a las 8» o «hasta el lunes» (`agent_profile.encendido_hasta`, migración 0080).
- [x] T17 Migración 0081: valor por profesional (`turno_tipo.honorarios`), importe del turno que asistió, «turnos solo este mes y el siguiente», plantilla de confirmación y su envío.
- [x] T18 Agenda: arrastrar un turno lo mueve (con confirmación); la franja libre a la derecha elige un rango aunque haya turnos. «Agenda de mañana» por doctor para imprimir.
- [x] T19 Hoy (`/hoy`): preagendas, chats sin responder, turnos de hoy y confirmaciones de mañana por plantilla (409 hasta que Meta la apruebe).
- [x] T20 Bandeja (`bandeja` en el archivo del cliente): vistas Necesitan respuesta, Derivadas por la IA, Todas y Cerrados; etiquetas IA derivó, Pide turno y Paciente; Paciente y Turnos en el panel; pestaña «Confirmar turno»; `{doctor}`, `{dia}` y `{hora}` en respuestas rápidas.
- [x] T21 Turnos en tablero por etapa con Asiste, Cancela y No calificado; Pacientes con último y próximo turno, doctor y origen; la página del paciente con su historial; Resultados con la sección del consultorio.
- [x] T22 `scripts/e2e-agenda.mjs` y `scripts/e2e-turnos.mjs` en verde, con los chequeos v11.

## v2 — Segunda tanda (8/12)

- [x] T23 Hoy: la columna derecha son los turnos del día (pasados arriba, los que faltan abajo) con Asistió y Ausente; «Chats sin responder» sale de Hoy.
- [x] T24 Vista del turno: con Turnos quedan Timeline y Últimos mensajes; textos sin género fijo («Alta de turno», «Ver el detalle», «Agregar turno»).
- [x] T25 Cerrar como desplegable: Asiste con confirmación (marca el turno como asistido), Cancela pregunta si reprograma (ventana con la agenda del día) o pide motivo, No calificado pide motivo. `motivoObligatorioPara` para los cierres de `cierresConMotivo`.
- [x] T26 Agenda con el diseño nuevo: una sola barra, doctores en círculos que se prenden y apagan, acciones con ícono que se abren al pasar el mouse, cabecera del doctor en una línea.
- [x] T27 La lista de turnos del día usa las acciones de la agenda (Asistió, Ausente, Cancelar turno) y muestra «Ausente».
