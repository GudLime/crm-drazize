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

