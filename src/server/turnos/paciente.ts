import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

/**
 * v11 — Lo que el consultorio sabe de un paciente por sus turnos: el
 * historial, la primera y la última consulta (las que asistió), el próximo
 * turno y con qué doctor se atiende más. Lo usan el panel del chat y la
 * página del paciente.
 */

export type TurnoDelPaciente = {
  id: string;
  oportunidadId: string;
  inicio: string;
  profesional: string;
  profesionalId: string;
  tipo: string;
  estado: string;
  ausente: boolean;
  sobreturno: boolean;
  importeCentavos: number | null;
};

export type HistorialPaciente = {
  turnos: TurnoDelPaciente[];
  primeraConsulta: string | null;
  ultimaConsulta: string | null;
  proximo: TurnoDelPaciente | null;
  doctorHabitual: string | null;
  asistencias: number;
  ausencias: number;
};

const MOTIVO_AUSENTE = "No asistió al turno";

export async function historialDelPaciente(organizationId: string, contactId: string, ahora = new Date()): Promise<HistorialPaciente> {
  const filas = await getDb()
    .select({
      t: schema.turno,
      estado: schema.oportunidad.estado,
      motivo: schema.oportunidad.motivoCierre,
      profesional: schema.turnoProfesional.nombre,
    })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.contactId, contactId)))
    .orderBy(asc(schema.turno.inicio));
  const turnos: TurnoDelPaciente[] = filas.map((f) => ({
    id: f.t.id,
    oportunidadId: f.t.oportunidadId,
    inicio: f.t.inicio.toISOString(),
    profesional: f.profesional,
    profesionalId: f.t.profesionalId,
    tipo: f.t.tipoNombre,
    estado: f.estado,
    ausente: f.estado === "no_calificado" || (f.estado === "perdido" && f.motivo === MOTIVO_AUSENTE),
    sobreturno: f.t.sobreturno,
    importeCentavos: f.t.importeCentavos,
  }));
  const asistidos = turnos.filter((t) => t.estado === "compro");
  const proximo = turnos.find((t) => new Date(t.inicio) >= ahora && (t.estado === "visito" || t.estado === "reservo")) ?? null;
  const porDoctor = new Map<string, number>();
  for (const t of asistidos.length ? asistidos : turnos) porDoctor.set(t.profesional, (porDoctor.get(t.profesional) ?? 0) + 1);
  // Si la recepción lo eligió (o dijo «Ninguno»), gana eso.
  const [elegido] = await getDb()
    .select({ id: schema.contact.profesionalId, nombre: schema.turnoProfesional.nombre })
    .from(schema.contact)
    .leftJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.contact.profesionalId))
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  const doctorHabitual = elegido?.id ? elegido.nombre : [...porDoctor.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    turnos,
    primeraConsulta: asistidos[0]?.inicio ?? null,
    ultimaConsulta: asistidos.at(-1)?.inicio ?? null,
    proximo,
    doctorHabitual,
    asistencias: asistidos.length,
    ausencias: turnos.filter((t) => t.ausente).length,
  };
}

export type ResumenTurnos = { ultimo: string | null; proximo: string | null; doctor: string | null; origen: string | null };

/** v11 — Para la lista de Pacientes: último turno al que vino, el próximo, el doctor que más lo atiende y el origen. */
export async function resumenDeTurnos(organizationId: string, contactIds: string[], ahora = new Date()): Promise<Map<string, ResumenTurnos>> {
  const out = new Map<string, ResumenTurnos>();
  if (!contactIds.length) return out;
  const [filas, origenes, elegidos] = await Promise.all([
    getDb()
      .select({
        contactId: schema.turno.contactId,
        inicio: schema.turno.inicio,
        estado: schema.oportunidad.estado,
        profesional: schema.turnoProfesional.nombre,
      })
      .from(schema.turno)
      .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
      .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
      .where(scoped(schema.turno.organizationId, organizationId, inArray(schema.turno.contactId, contactIds)))
      .orderBy(asc(schema.turno.inicio)),
    getDb()
      .select({ contactId: schema.oportunidad.contactId, origen: schema.oportunidad.origen })
      .from(schema.oportunidad)
      .where(scoped(schema.oportunidad.organizationId, organizationId, inArray(schema.oportunidad.contactId, contactIds)))
      .orderBy(asc(schema.oportunidad.createdAt)),
    getDb()
      .select({ contactId: schema.contact.id, nombre: schema.turnoProfesional.nombre })
      .from(schema.contact)
      .leftJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.contact.profesionalId))
      .where(scoped(schema.contact.organizationId, organizationId, and(inArray(schema.contact.id, contactIds), isNotNull(schema.contact.profesionalId)))),
  ]);
  const doctores = new Map<string, Map<string, number>>();
  for (const id of contactIds) out.set(id, { ultimo: null, proximo: null, doctor: null, origen: null });
  for (const f of filas) {
    const r = out.get(f.contactId);
    if (!r) continue;
    if (f.estado === "compro") {
      r.ultimo = f.inicio.toISOString();
      const m = doctores.get(f.contactId) ?? new Map<string, number>();
      m.set(f.profesional, (m.get(f.profesional) ?? 0) + 1);
      doctores.set(f.contactId, m);
    } else if (!r.proximo && f.inicio >= ahora && (f.estado === "visito" || f.estado === "reservo")) {
      r.proximo = f.inicio.toISOString();
      if (!r.doctor) r.doctor = f.profesional;
    }
  }
  for (const [id, m] of doctores) {
    const r = out.get(id);
    if (r) r.doctor = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r.doctor;
  }
  // El que eligió la recepción (o «Ninguno») gana.
  for (const e of elegidos) {
    const r = out.get(e.contactId);
    if (r) r.doctor = e.nombre;
  }
  for (const o of origenes) {
    const r = o.contactId ? out.get(o.contactId) : undefined;
    if (r && o.origen) r.origen = o.origen;
  }
  return out;
}
