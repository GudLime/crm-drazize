import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { GrillaSemanal, HorarioSemanal } from "@/lib/db/turnos-tables";
import { scoped } from "@/lib/db/tenant";
import { normalizarTelefono } from "@/lib/telefono";
import { addDaysISO, dayIsoInTz, isValidTimeZone, zonedWallClockToUtc } from "@/lib/time/slots";
import {
  celdasDelDia,
  celdasLibres,
  daElTipo,
  duracionCon,
  honorarioCon,
  horizonte,
  iniciosDelDia,
  iniciosLibres,
  normalizarGrilla,
  normalizarHorario,
  normalizarNombre,
  problemasDeGrilla,
  problemasDeHorario,
  repartir,
  type AgendaDe,
  type Celda,
  type InicioConProfesional,
  type Rato,
} from "@/lib/turnos";
import { ESTADOS_ABIERTOS, ESTADOS_ABIERTOS_LISTA, type EstadoOportunidad } from "@/lib/ventas";
import { cambiarEstadoOportunidad, registrarCreada, type Actor } from "@/server/oportunidad-historial";
import { origenQueQueda } from "@/lib/leads-web";
import { SIN_PROFESIONAL } from "@/lib/vocabulario";

/**
 * 072 — Turnos de consultorio: configuración, bloqueos, disponibilidad y toma
 * del turno. Lo que se calcula sin base vive en `lib/turnos.ts`; acá se juntan
 * los datos y se escribe. Lo usan la pantalla de Turnos, Ajustes → Turnos y el
 * cerebro (`server/turnos/bot.ts`).
 */

export class TurnoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** Ocupan horario los confirmados (abiertos) y los que Asistió; Ausente y Canceló lo liberan. */
export const ESTADOS_QUE_OCUPAN: EstadoOportunidad[] = [...ESTADOS_ABIERTOS, "compro"];

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// ─── Configuración ──────────────────────────────────────────────────────

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

export const ajustesSchema = z.object({
  zonaHoraria: z.string().trim().min(3).max(60).refine(isValidTimeZone, "Zona horaria desconocida"),
  anticipacionDias: z.number().int().min(0).max(365),
  avisoMinutos: z.number().int().min(0).max(14 * 24 * 60),
  pasoMinutos: z.number().int().min(5).max(240),
  direccion: textoOpcional(200),
  comoLlegar: textoOpcional(500),
  coberturas: textoOpcional(500),
  edades: textoOpcional(120),
  politicaCancelacion: textoOpcional(500),
  /** v11 — Los turnos del agente quedan en Preagenda hasta que alguien los confirma. */
  agenteEnPreagenda: z.boolean().default(false),
  /** v11 — Turnos solo hasta el fin del mes siguiente. */
  hastaMesSiguiente: z.boolean().default(false),
  /** v11 — Nombre de la plantilla aprobada para confirmar los turnos de mañana. */
  plantillaConfirmacion: z.string().trim().max(512).nullable().default(null),
});
export type AjustesTurnos = z.infer<typeof ajustesSchema>;

const profesionalSchema = z.object({
  id: z.string().min(1).max(40).nullable().optional(),
  nombre: z.string().trim().min(1).max(80),
  especialidad: textoOpcional(80),
  horario: z.record(z.string(), z.unknown()),
  /** v11 — Cada cuántos minutos empieza un turno con este profesional; null = el del consultorio. */
  pasoMinutos: z.number().int().min(5).max(240).nullable().optional(),
  /**
   * v11 — Horarios fijos por día: `{hora, minutos, tipos}` con los tipos por
   * NOMBRE (los nuevos todavía no tienen id); un día sin lista usa las franjas.
   */
  grilla: z.record(z.string(), z.unknown()).nullable().optional(),
  activo: z.boolean().default(true),
});

const tipoSchema = z.object({
  id: z.string().min(1).max(40).nullable().optional(),
  nombre: z.string().trim().min(1).max(60),
  duracionMinutos: z.number().int().min(5).max(8 * 60),
  honorarioCentavos: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  porDefecto: z.boolean().default(false),
  /** Por NOMBRE de profesional (los nuevos todavía no tienen id); vacío = todos. */
  profesionales: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  /** v11 — Duración con un profesional en particular, por NOMBRE del profesional. */
  duraciones: z.record(z.string().trim().min(1).max(80), z.number().int().min(5).max(8 * 60)).optional(),
  /** v11 — El valor con un profesional en particular (centavos), por NOMBRE del profesional. */
  honorarios: z.record(z.string().trim().min(1).max(80), z.number().int().min(0).max(1_000_000_000)).optional(),
});

export const configuracionSchema = z.object({
  ajustes: ajustesSchema,
  profesionales: z.array(profesionalSchema).max(50),
  tipos: z.array(tipoSchema).max(30),
});
export type ConfiguracionTurnos = z.infer<typeof configuracionSchema>;

const AJUSTES_POR_DEFECTO: AjustesTurnos = {
  zonaHoraria: "America/Argentina/Buenos_Aires",
  anticipacionDias: 30,
  avisoMinutos: 120,
  pasoMinutos: 15,
  direccion: null,
  comoLlegar: null,
  coberturas: null,
  edades: null,
  politicaCancelacion: null,
  agenteEnPreagenda: false,
  hastaMesSiguiente: false,
  plantillaConfirmacion: null,
};

export type Profesional = {
  id: string;
  nombre: string;
  especialidad: string | null;
  horario: HorarioSemanal;
  /** v11 — null = el paso del consultorio. */
  pasoMinutos: number | null;
  /** v11 — Con ids de tipo. */
  grilla: GrillaSemanal;
  activo: boolean;
  orden: number;
};

/** v11 — Cómo se dan los turnos de un profesional, con el paso del consultorio si no tiene uno propio. */
export function agendaDe(p: Pick<Profesional, "horario" | "grilla" | "pasoMinutos">, pasoConsultorio: number): AgendaDe {
  return { horario: p.horario, grilla: p.grilla, pasoMinutos: p.pasoMinutos ?? pasoConsultorio };
}

export type Tipo = {
  id: string;
  nombre: string;
  duracionMinutos: number;
  honorarioCentavos: number | null;
  porDefecto: boolean;
  /** Ids. */
  profesionales: string[];
  /** v11 — `{profesionalId: minutos}`. */
  duraciones: Record<string, number>;
  /** v11 — `{profesionalId: centavos}`. */
  honorarios: Record<string, number>;
  orden: number;
};

export async function leerAjustes(organizationId: string): Promise<AjustesTurnos> {
  const [f] = await getDb()
    .select()
    .from(schema.turnoAjustes)
    .where(eq(schema.turnoAjustes.organizationId, organizationId))
    .limit(1);
  if (!f) return { ...AJUSTES_POR_DEFECTO };
  return {
    zonaHoraria: f.zonaHoraria,
    anticipacionDias: f.anticipacionDias,
    avisoMinutos: f.avisoMinutos,
    pasoMinutos: f.pasoMinutos,
    direccion: f.direccion,
    comoLlegar: f.comoLlegar,
    coberturas: f.coberturas,
    edades: f.edades,
    politicaCancelacion: f.politicaCancelacion,
    agenteEnPreagenda: f.agenteEnPreagenda,
    hastaMesSiguiente: f.hastaMesSiguiente,
    plantillaConfirmacion: f.plantillaConfirmacion,
  };
}

export async function leerProfesionales(organizationId: string): Promise<Profesional[]> {
  const filas = await getDb()
    .select()
    .from(schema.turnoProfesional)
    .where(scoped(schema.turnoProfesional.organizationId, organizationId))
    .orderBy(asc(schema.turnoProfesional.orden), asc(schema.turnoProfesional.nombre));
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    especialidad: f.especialidad,
    horario: normalizarHorario(f.horario),
    pasoMinutos: f.pasoMinutos ?? null,
    grilla: normalizarGrilla(f.grilla),
    activo: f.activo,
    orden: f.orden,
  }));
}

export async function leerTipos(organizationId: string): Promise<Tipo[]> {
  const filas = await getDb()
    .select()
    .from(schema.turnoTipo)
    .where(scoped(schema.turnoTipo.organizationId, organizationId))
    .orderBy(asc(schema.turnoTipo.orden), asc(schema.turnoTipo.nombre));
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    duracionMinutos: f.duracionMinutos,
    honorarioCentavos: f.honorarioCentavos,
    porDefecto: f.porDefecto,
    profesionales: Array.isArray(f.profesionales) ? f.profesionales : [],
    duraciones: duracionesValidas(f.duraciones),
    honorarios: duracionesValidas(f.honorarios),
    orden: f.orden,
  }));
}

function duracionesValidas(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) > 0)
  );
}

export async function leerConfiguracion(organizationId: string) {
  const [ajustes, profesionales, tipos] = await Promise.all([
    leerAjustes(organizationId),
    leerProfesionales(organizationId),
    leerTipos(organizationId),
  ]);
  return { ajustes, profesionales, tipos };
}
export type Configuracion = Awaited<ReturnType<typeof leerConfiguracion>>;

/**
 * Guarda la configuración entera. Un profesional con `id` se actualiza (si
 * cambia de nombre, sus turnos lo siguen); uno que falta se borra, salvo que
 * tenga turnos: entonces hay que desactivarlo. Un tipo que falta se borra (sus
 * turnos guardan el nombre). Queda siempre un solo tipo por defecto.
 */
export async function guardarConfiguracion(organizationId: string, c: ConfiguracionTurnos): Promise<void> {
  const repetido = (lista: { nombre: string }[]) => {
    const vistos = new Set<string>();
    for (const x of lista) {
      const k = normalizarNombre(x.nombre) || x.nombre.toLowerCase();
      if (vistos.has(k)) return x.nombre;
      vistos.add(k);
    }
    return null;
  };
  const profRepetido = repetido(c.profesionales);
  if (profRepetido) throw new TurnoError(422, "profesional_repetido", `«${profRepetido}» está repetido`);
  const tipoRepetido = repetido(c.tipos);
  if (tipoRepetido) throw new TurnoError(422, "tipo_repetido", `«${tipoRepetido}» está repetido`);
  const nombresTipos = new Set(c.tipos.map((t) => t.nombre));
  for (const p of c.profesionales) {
    const problemas = problemasDeHorario(p.horario);
    if (problemas.length) throw new TurnoError(422, "horario", `${p.nombre}: ${problemas[0]}`);
    const enGrilla = problemasDeGrilla(p.grilla);
    if (enGrilla.length) throw new TurnoError(422, "horario", `${p.nombre}: ${enGrilla[0]}`);
    for (const h of Object.values(normalizarGrilla(p.grilla)).flat()) {
      const falta = h.tipos.find((n) => !nombresTipos.has(n));
      if (falta) throw new TurnoError(422, "grilla_tipo", `${p.nombre}: «${falta}» no es un tipo de consulta de la lista`);
    }
  }
  const nombresNuevos = new Set(c.profesionales.map((p) => p.nombre));
  for (const t of c.tipos) {
    const falta =
      t.profesionales.find((n) => !nombresNuevos.has(n)) ??
      Object.keys(t.duraciones ?? {}).find((n) => !nombresNuevos.has(n)) ??
      Object.keys(t.honorarios ?? {}).find((n) => !nombresNuevos.has(n));
    if (falta) throw new TurnoError(422, "tipo_profesional", `${t.nombre}: «${falta}» no es un profesional de la lista`);
  }

  const actuales = await leerProfesionales(organizationId);
  const porId = new Map(actuales.map((p) => [p.id, p]));
  const quedan = new Set(c.profesionales.map((p) => p.id).filter((id): id is string => !!id && porId.has(id)));
  const borrados = actuales.filter((p) => !quedan.has(p.id));
  if (borrados.length) {
    const conTurnos = await getDb()
      .select({ id: schema.turno.profesionalId })
      .from(schema.turno)
      .where(scoped(schema.turno.organizationId, organizationId, inArray(schema.turno.profesionalId, borrados.map((p) => p.id))))
      .limit(1);
    if (conTurnos[0]) {
      const p = porId.get(conTurnos[0].id);
      throw new TurnoError(409, "profesional_con_turnos", `«${p?.nombre ?? "Ese profesional"}» tiene turnos: desactivalo en vez de sacarlo`);
    }
  }

  const tiposActuales = await leerTipos(organizationId);
  const tiposPorId = new Map(tiposActuales.map((t) => [t.id, t]));
  // Uno solo por defecto: el primero marcado; si ninguno, el primero de la lista.
  const indiceDefecto = Math.max(0, c.tipos.findIndex((t) => t.porDefecto));

  await getDb().transaction(async (tx) => {
    await tx
      .insert(schema.turnoAjustes)
      .values({ organizationId, ...c.ajustes, updatedAt: new Date() })
      .onConflictDoUpdate({ target: schema.turnoAjustes.organizationId, set: { ...c.ajustes, updatedAt: new Date() } });

    if (borrados.length) {
      await tx.delete(schema.turnoProfesional).where(
        scoped(schema.turnoProfesional.organizationId, organizationId, inArray(schema.turnoProfesional.id, borrados.map((p) => p.id)))
      );
    }
    // Nombre provisorio a los que cambian, para poder intercambiar dos nombres sin chocar con el índice único.
    for (const p of c.profesionales) {
      if (p.id && porId.has(p.id) && porId.get(p.id)!.nombre !== p.nombre) {
        await tx.update(schema.turnoProfesional).set({ nombre: `~${p.id}` }).where(eq(schema.turnoProfesional.id, p.id));
      }
    }
    const idDeNombre = new Map<string, string>();
    for (const [orden, p] of c.profesionales.entries()) {
      const datos = {
        nombre: p.nombre,
        especialidad: p.especialidad ?? null,
        horario: normalizarHorario(p.horario),
        // Sin el campo, queda el que tenía (null = el del consultorio).
        pasoMinutos: p.pasoMinutos === undefined ? (p.id ? (porId.get(p.id)?.pasoMinutos ?? null) : null) : p.pasoMinutos,
        activo: p.activo,
        orden,
        updatedAt: new Date(),
      };
      if (p.id && porId.has(p.id)) {
        await tx
          .update(schema.turnoProfesional)
          .set(datos)
          .where(scoped(schema.turnoProfesional.organizationId, organizationId, eq(schema.turnoProfesional.id, p.id)));
        idDeNombre.set(p.nombre, p.id);
      } else {
        const id = newId("turnoProfesional");
        await tx.insert(schema.turnoProfesional).values({ id, organizationId, ...datos });
        idDeNombre.set(p.nombre, id);
      }
    }

    const quedanTipos = new Set(c.tipos.map((t) => t.id).filter((id): id is string => !!id && tiposPorId.has(id)));
    const tiposBorrados = tiposActuales.filter((t) => !quedanTipos.has(t.id));
    if (tiposBorrados.length) {
      await tx
        .delete(schema.turnoTipo)
        .where(scoped(schema.turnoTipo.organizationId, organizationId, inArray(schema.turnoTipo.id, tiposBorrados.map((t) => t.id))));
    }
    // Primero nadie por defecto y nombres provisorios: el índice único no deja pasar por estados intermedios.
    await tx.update(schema.turnoTipo).set({ porDefecto: false }).where(scoped(schema.turnoTipo.organizationId, organizationId));
    for (const t of c.tipos) {
      if (t.id && tiposPorId.has(t.id) && tiposPorId.get(t.id)!.nombre !== t.nombre) {
        await tx.update(schema.turnoTipo).set({ nombre: `~${t.id}` }).where(eq(schema.turnoTipo.id, t.id));
      }
    }
    const idDeTipo = new Map<string, string>();
    for (const [orden, t] of c.tipos.entries()) {
      const datos = {
        nombre: t.nombre,
        duracionMinutos: t.duracionMinutos,
        honorarioCentavos: t.honorarioCentavos ?? null,
        porDefecto: orden === indiceDefecto,
        profesionales: t.profesionales.map((n) => idDeNombre.get(n)!).filter(Boolean),
        // Sin el campo, quedan las que tenía.
        duraciones:
          t.duraciones === undefined
            ? ((t.id ? tiposPorId.get(t.id)?.duraciones : undefined) ?? {})
            : Object.fromEntries(
                Object.entries(t.duraciones)
                  .map(([n, min]) => [idDeNombre.get(n), min] as const)
                  .filter((e): e is readonly [string, number] => Boolean(e[0]) && e[1] !== t.duracionMinutos)
              ),
        // Sin el campo, quedan los que tenía.
        honorarios:
          t.honorarios === undefined
            ? ((t.id ? tiposPorId.get(t.id)?.honorarios : undefined) ?? {})
            : Object.fromEntries(
                Object.entries(t.honorarios)
                  .map(([n, c]) => [idDeNombre.get(n), c] as const)
                  .filter((e): e is readonly [string, number] => Boolean(e[0]) && e[1] > 0)
              ),
        orden,
        updatedAt: new Date(),
      };
      if (t.id && tiposPorId.has(t.id)) {
        await tx
          .update(schema.turnoTipo)
          .set(datos)
          .where(scoped(schema.turnoTipo.organizationId, organizationId, eq(schema.turnoTipo.id, t.id)));
        idDeTipo.set(t.nombre, t.id);
      } else {
        const id = newId("turnoTipo");
        await tx.insert(schema.turnoTipo).values({ id, organizationId, ...datos });
        idDeTipo.set(t.nombre, id);
      }
    }

    // v11 — La grilla nombra tipos: va después de que todos tengan id.
    for (const p of c.profesionales) {
      const id = idDeNombre.get(p.nombre);
      // Sin el campo, queda la grilla que tenía.
      if (!id || p.grilla === undefined) continue;
      const grilla = normalizarGrilla(p.grilla);
      const conIds: GrillaSemanal = {};
      for (const [dia, lista] of Object.entries(grilla) as [keyof GrillaSemanal, NonNullable<GrillaSemanal[keyof GrillaSemanal]>][]) {
        conIds[dia] = lista.map((h) => ({ ...h, tipos: h.tipos.map((n) => idDeTipo.get(n)!).filter(Boolean) }));
      }
      await tx
        .update(schema.turnoProfesional)
        .set({ grilla: Object.keys(conIds).length ? conIds : null })
        .where(scoped(schema.turnoProfesional.organizationId, organizationId, eq(schema.turnoProfesional.id, id)));
    }
  });
}

/** La configuración para la pantalla: los tipos dicen sus profesionales por nombre, y la grilla sus tipos. */
export async function configuracionParaPantalla(organizationId: string) {
  const c = await leerConfiguracion(organizationId);
  const nombre = new Map(c.profesionales.map((p) => [p.id, p.nombre]));
  const nombreTipo = new Map(c.tipos.map((t) => [t.id, t.nombre]));
  return {
    ajustes: c.ajustes,
    profesionales: c.profesionales.map((p) => ({
      ...p,
      grilla: Object.fromEntries(
        Object.entries(p.grilla).map(([dia, lista]) => [
          dia,
          (lista ?? []).map((h) => ({ ...h, tipos: h.tipos.map((id) => nombreTipo.get(id)).filter((n): n is string => !!n) })),
        ])
      ),
    })),
    tipos: c.tipos.map((t) => ({
      ...t,
      profesionales: t.profesionales.map((id) => nombre.get(id)).filter((n): n is string => !!n),
      duraciones: Object.fromEntries(
        Object.entries(t.duraciones)
          .map(([id, min]) => [nombre.get(id), min] as const)
          .filter((e): e is readonly [string, number] => Boolean(e[0]))
      ),
      honorarios: Object.fromEntries(
        Object.entries(t.honorarios)
          .map(([id, c]) => [nombre.get(id), c] as const)
          .filter((e): e is readonly [string, number] => Boolean(e[0]))
      ),
    })),
  };
}

// ─── Bloqueos ───────────────────────────────────────────────────────────

export const bloqueoSchema = z.object({
  profesionalId: z.string().min(1).max(40).nullable().optional(),
  /** Día del consultorio y hora de pared; sin hora, el día entero. */
  desdeFecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD"),
  desdeHora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  hastaFecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD"),
  hastaHora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  motivo: textoOpcional(120),
});

export type Bloqueo = { id: string; profesionalId: string | null; desde: string; hasta: string; motivo: string | null };

export async function listarBloqueos(organizationId: string, desde: Date, hasta: Date): Promise<Bloqueo[]> {
  const filas = await getDb()
    .select()
    .from(schema.turnoBloqueo)
    .where(
      scoped(
        schema.turnoBloqueo.organizationId,
        organizationId,
        and(lt(schema.turnoBloqueo.desde, hasta), gt(schema.turnoBloqueo.hasta, desde))
      )
    )
    .orderBy(asc(schema.turnoBloqueo.desde));
  return filas.map((f) => ({
    id: f.id,
    profesionalId: f.profesionalId,
    desde: f.desde.toISOString(),
    hasta: f.hasta.toISOString(),
    motivo: f.motivo,
  }));
}

export async function crearBloqueo(organizationId: string, input: z.infer<typeof bloqueoSchema>): Promise<Bloqueo> {
  const { zonaHoraria } = await leerAjustes(organizationId);
  const desde = zonedWallClockToUtc(input.desdeFecha, input.desdeHora ?? "00:00", zonaHoraria);
  // Sin hora de fin, hasta el final de ese día (el comienzo del siguiente).
  const hasta = input.hastaHora
    ? zonedWallClockToUtc(input.hastaFecha, input.hastaHora, zonaHoraria)
    : zonedWallClockToUtc(addDaysISO(input.hastaFecha, 1), "00:00", zonaHoraria);
  if (!desde || !hasta || hasta <= desde) throw new TurnoError(422, "invalid_body", "El bloqueo tiene que terminar después de empezar");
  if (input.profesionalId) {
    const [p] = await getDb()
      .select({ id: schema.turnoProfesional.id })
      .from(schema.turnoProfesional)
      .where(scoped(schema.turnoProfesional.organizationId, organizationId, eq(schema.turnoProfesional.id, input.profesionalId)))
      .limit(1);
    if (!p) throw new TurnoError(404, "not_found", "Ese profesional no existe");
  }
  const [f] = await getDb()
    .insert(schema.turnoBloqueo)
    .values({ id: newId("turnoBloqueo"), organizationId, profesionalId: input.profesionalId ?? null, desde, hasta, motivo: input.motivo ?? null })
    .returning();
  return { id: f!.id, profesionalId: f!.profesionalId, desde: f!.desde.toISOString(), hasta: f!.hasta.toISOString(), motivo: f!.motivo };
}

export async function borrarBloqueo(organizationId: string, id: string): Promise<void> {
  const borrados = await getDb()
    .delete(schema.turnoBloqueo)
    .where(scoped(schema.turnoBloqueo.organizationId, organizationId, eq(schema.turnoBloqueo.id, id)))
    .returning({ id: schema.turnoBloqueo.id });
  if (!borrados.length) throw new TurnoError(404, "not_found", "Ese bloqueo no existe");
}

// ─── Ocupación y disponibilidad ─────────────────────────────────────────

/** Lo que ocupa a un profesional en un rango: sus turnos que ocupan y los bloqueos (suyos o del consultorio). */
async function ocupadosDe(
  db: Db | Tx,
  organizationId: string,
  profesionalId: string,
  desde: Date,
  hasta: Date,
  exceptoTurno?: string,
  /**
   * Para lo que ofrece y reserva el agente: un sobreturno también ocupa. Si se
   * cancela el turno que tenía debajo, ese horario sigue teniendo un paciente.
   */
  conSobreturnos = false
): Promise<Rato[]> {
  const turnos = await db
    .select({ id: schema.turno.id, inicio: schema.turno.inicio, duracion: schema.turno.duracionMinutos })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(
          eq(schema.turno.profesionalId, profesionalId),
          inArray(schema.oportunidad.estado, ESTADOS_QUE_OCUPAN),
          // v11 — Un sobreturno va encima de otro: para el equipo no ocupa.
          conSobreturnos ? undefined : eq(schema.turno.sobreturno, false),
          // Un turno de hasta 8 horas que empezó antes del rango puede pisarlo.
          gt(schema.turno.inicio, new Date(desde.getTime() - 8 * 3_600_000)),
          lt(schema.turno.inicio, hasta)
        )
      )
    );
  const bloqueos = await db
    .select({ desde: schema.turnoBloqueo.desde, hasta: schema.turnoBloqueo.hasta })
    .from(schema.turnoBloqueo)
    .where(
      scoped(
        schema.turnoBloqueo.organizationId,
        organizationId,
        and(
          or(eq(schema.turnoBloqueo.profesionalId, profesionalId), isNull(schema.turnoBloqueo.profesionalId)),
          lt(schema.turnoBloqueo.desde, hasta),
          gt(schema.turnoBloqueo.hasta, desde)
        )
      )
    );
  return [
    ...turnos
      .filter((t) => t.id !== exceptoTurno)
      .map((t) => ({ desde: t.inicio.toISOString(), hasta: new Date(t.inicio.getTime() + t.duracion * 60_000).toISOString() })),
    ...bloqueos.map((b) => ({ desde: b.desde.toISOString(), hasta: b.hasta.toISOString() })),
  ];
}

/** Del rango de días del consultorio a instantes UTC (desde el comienzo del primero hasta el final del último). */
function rangoUtc(desdeFecha: string, hastaFecha: string, zona: string): { desde: Date; hasta: Date } {
  return {
    desde: zonedWallClockToUtc(desdeFecha, "00:00", zona) ?? new Date(`${desdeFecha}T00:00:00Z`),
    hasta: zonedWallClockToUtc(addDaysISO(hastaFecha, 1), "00:00", zona) ?? new Date(`${hastaFecha}T23:59:59Z`),
  };
}

/** Cuántos turnos que ocupan tiene cada profesional cada día (para repartir parejo). */
async function cargaPorDia(organizationId: string, desde: Date, hasta: Date, zona: string): Promise<Map<string, number>> {
  const filas = await getDb()
    .select({ profesionalId: schema.turno.profesionalId, inicio: schema.turno.inicio })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(inArray(schema.oportunidad.estado, ESTADOS_QUE_OCUPAN), gt(schema.turno.inicio, desde), lt(schema.turno.inicio, hasta))
      )
    );
  const carga = new Map<string, number>();
  for (const f of filas) {
    const k = `${f.profesionalId}|${dayIsoInTz(f.inicio, zona)}`;
    carga.set(k, (carga.get(k) ?? 0) + 1);
  }
  return carga;
}

/**
 * Los inicios libres, uno por instante, entre los profesionales pedidos que
 * dan el tipo. Las fechas son días del consultorio; se recortan a lo que la
 * anticipación permite.
 */
export async function huecosLibres(
  organizationId: string,
  input: {
    config: Configuracion;
    profesionalIds: readonly string[];
    tipo: Tipo;
    desdeFecha: string;
    hastaFecha: string;
    ahora: Date;
    /** v11 — Para una persona del equipo: sin aviso mínimo y con al menos este horizonte en días. */
    equipo?: { horizonteDias: number };
    /** Para el alta a mano: un sobreturno no ocupa (el agente siempre lo cuenta como ocupado). */
    ignorarSobreturnos?: boolean;
  }
): Promise<(InicioConProfesional & { duracionMinutos: number })[]> {
  const { ajustes } = input.config;
  const { hoy, hasta } = horizonte(
    input.ahora,
    ajustes.zonaHoraria,
    input.equipo ? Math.max(ajustes.anticipacionDias, input.equipo.horizonteDias) : ajustes.anticipacionDias,
    ajustes.hastaMesSiguiente
  );
  const desdeFecha = input.desdeFecha < hoy ? hoy : input.desdeFecha;
  const hastaFecha = input.hastaFecha > hasta ? hasta : input.hastaFecha;
  if (desdeFecha > hastaFecha) return [];
  const rango = rangoUtc(desdeFecha, hastaFecha, ajustes.zonaHoraria);
  const candidatos = input.config.profesionales.filter(
    (p) => p.activo && input.profesionalIds.includes(p.id) && daElTipo(input.tipo, p.id)
  );
  const porProfesional = await Promise.all(
    candidatos.map(async (p) => ({
      profesionalId: p.id,
      orden: p.orden,
      inicios: iniciosLibres({
        desdeFecha,
        hastaFecha,
        horario: p.horario,
        grilla: p.grilla,
        tipoId: input.tipo.id,
        zona: ajustes.zonaHoraria,
        pasoMinutos: p.pasoMinutos ?? ajustes.pasoMinutos,
        duracionMinutos: duracionCon(input.tipo, p.id),
        ahora: input.ahora,
        avisoMinutos: input.equipo ? 0 : ajustes.avisoMinutos,
        ocupados: await ocupadosDe(getDb(), organizationId, p.id, rango.desde, rango.hasta, undefined, !input.equipo && !input.ignorarSobreturnos),
      }),
    }))
  );
  const carga = candidatos.length > 1 ? await cargaPorDia(organizationId, rango.desde, rango.hasta, ajustes.zonaHoraria) : new Map<string, number>();
  return repartir(porProfesional, (id, inicio) => carga.get(`${id}|${dayIsoInTz(new Date(inicio), ajustes.zonaHoraria)}`) ?? 0).map((x) => ({
    ...x,
    duracionMinutos: duracionCon(input.tipo, x.profesionalId),
  }));
}

// ─── Tomar un turno ─────────────────────────────────────────────────────

export type TurnoCreado = {
  id: string;
  oportunidadId: string;
  contactId: string;
  profesionalId: string;
  tipoNombre: string;
  inicio: string;
  duracionMinutos: number;
  nombre: string;
  /** v11 — `visito` (Preagenda) o `reservo` (Confirmado). */
  estado: "visito" | "reservo";
  sobreturno: boolean;
};

/**
 * Toma el horario y crea el turno (y su oportunidad en Turno confirmado) en
 * una transacción. Un bloqueo por profesional y día hace que dos pedidos a la
 * vez por el mismo hueco no entren los dos: el segundo ve el turno del primero
 * y recibe 409 `sin_lugar`.
 */
export async function tomarTurno(
  organizationId: string,
  input: {
    contactId: string;
    conversationId?: string | null;
    profesionalId: string;
    tipoId: string;
    inicio: string;
    nombre: string;
    canal: "whatsapp" | "manual" | "telefono";
    notas?: string | null;
    actor: Actor;
    /** Una persona del equipo puede dar un turno fuera del horario o del aviso mínimo (nunca encima de otro). */
    forzarHorario?: boolean;
    /** v11 — En qué etapa entra: Preagenda (`visito`) o Confirmado (`reservo`, por defecto). */
    estado?: "visito" | "reservo";
    /** v11 — Va encima de otro turno: no se fija si el horario está libre. Solo el equipo. */
    sobreturno?: boolean;
    /** v11 — Otra duración que la del tipo (el rango que se eligió en la agenda). Solo el equipo. */
    duracionMinutos?: number | null;
    /** v11 — El origen de la oportunidad (Ajustes → Orígenes). */
    origen?: string | null;
    ahora?: Date;
  }
): Promise<TurnoCreado> {
  const inicio = new Date(input.inicio);
  if (Number.isNaN(inicio.getTime())) throw new TurnoError(422, "invalid_body", "Instante inválido");
  const config = await leerConfiguracion(organizationId);
  const profesional = config.profesionales.find((p) => p.id === input.profesionalId);
  if (!profesional) throw new TurnoError(404, "not_found", "Ese profesional no existe");
  if (!profesional.activo && !input.forzarHorario) throw new TurnoError(409, "profesional_inactivo", `${profesional.nombre} no está dando turnos`);
  const tipo = config.tipos.find((t) => t.id === input.tipoId);
  if (!tipo) throw new TurnoError(404, "not_found", "Ese tipo de consulta no existe");
  if (!daElTipo(tipo, profesional.id)) throw new TurnoError(409, "tipo_no_lo_da", `${profesional.nombre} no da ${tipo.nombre}`);

  const [contacto] = await getDb()
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, input.contactId)))
    .limit(1);
  if (!contacto) throw new TurnoError(404, "not_found", "Ese contacto no existe");

  const zona = config.ajustes.zonaHoraria;
  const fecha = dayIsoInTz(inicio, zona);
  const duracion = input.duracionMinutos && input.duracionMinutos > 0 ? input.duracionMinutos : duracionCon(tipo, profesional.id);
  const fin = new Date(inicio.getTime() + duracion * 60_000);
  const ahora = input.ahora ?? new Date();
  const estado = input.estado ?? "reservo";
  const sobreturno = Boolean(input.sobreturno);

  const creada = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`turno:${organizationId}:${profesional.id}:${fecha}`}))`);
    const rango = rangoUtc(fecha, fecha, zona);
    const ocupados = sobreturno
      ? []
      : await ocupadosDe(tx, organizationId, profesional.id, rango.desde, rango.hasta, undefined, input.actor.fuente === "ia" && !input.forzarHorario);
    if (sobreturno) {
      // Va encima de lo que haya: lo decide el equipo con el doctor.
    } else if (input.forzarHorario) {
      const pisa = ocupados.some((o) => inicio < new Date(o.hasta) && new Date(o.desde) < fin);
      if (pisa) throw new TurnoError(409, "sin_lugar", `${profesional.nombre} ya tiene algo en ese horario`);
    } else {
      const { hasta } = horizonte(ahora, zona, config.ajustes.anticipacionDias, config.ajustes.hastaMesSiguiente);
      const libres =
        fecha > hasta
          ? []
          : iniciosLibres({
              desdeFecha: fecha,
              hastaFecha: fecha,
              horario: profesional.horario,
              grilla: profesional.grilla,
              tipoId: tipo.id,
              zona,
              pasoMinutos: profesional.pasoMinutos ?? config.ajustes.pasoMinutos,
              duracionMinutos: duracion,
              ahora,
              avisoMinutos: config.ajustes.avisoMinutos,
              ocupados,
            });
      if (!libres.some((l) => Date.parse(l) === inicio.getTime())) {
        throw new TurnoError(409, "sin_lugar", `${profesional.nombre} no tiene libre ese horario`);
      }
    }

    // Si el contacto ya tiene una oportunidad abierta sin turno (Recibido,
    // Conoce información), es esa la que se confirma: no se abre otra.
    const [previaAbierta] = await tx
      .select({ op: schema.oportunidad })
      .from(schema.oportunidad)
      .leftJoin(schema.turno, eq(schema.turno.oportunidadId, schema.oportunidad.id))
      .where(
        scoped(
          schema.oportunidad.organizationId,
          organizationId,
          and(
            eq(schema.oportunidad.contactId, input.contactId),
            inArray(schema.oportunidad.estado, [...ESTADOS_ABIERTOS_LISTA]),
            isNull(schema.turno.id)
          )
        )
      )
      .orderBy(desc(schema.oportunidad.updatedAt))
      .limit(1);
    // Un turno que ya pasó antes de que se abriera esa consulta (la historia
    // que se carga a mano) no es de esa consulta: abre la suya.
    const previa = previaAbierta && inicio >= previaAbierta.op.createdAt ? previaAbierta : undefined;
    const origen = input.origen?.trim() || null;
    // 073 — Si chocan, gana Google Ads.
    if (previa && origen && origenQueQueda(previa.op.origen, origen) !== previa.op.origen) {
      await tx.update(schema.oportunidad).set({ origen }).where(eq(schema.oportunidad.id, previa.op.id));
    }
    const [op] = previa
      ? [previa.op]
      : await tx
          .insert(schema.oportunidad)
          .values({ id: newId("oportunidad"), organizationId, nombre: input.nombre, contactId: input.contactId, estado, origen })
          .returning();
    const [t] = await tx
      .insert(schema.turno)
      .values({
        id: newId("turno"),
        organizationId,
        oportunidadId: op!.id,
        contactId: input.contactId,
        conversationId: input.conversationId ?? null,
        profesionalId: profesional.id,
        tipoId: tipo.id,
        tipoNombre: tipo.nombre,
        inicio,
        duracionMinutos: duracion,
        nombre: input.nombre,
        canal: input.canal,
        notas: input.notas ?? null,
        sobreturno,
      })
      .returning();
    // Si estaba marcado «sin doctor» en la Bandeja, con un turno nuevo ya tiene.
    await tx
      .update(schema.contact)
      .set({ profesionalId: null })
      .where(scoped(schema.contact.organizationId, organizationId, and(eq(schema.contact.id, input.contactId), eq(schema.contact.profesionalId, SIN_PROFESIONAL))));
    return { op: op!, t: t!, previa: Boolean(previa) };
  });

  if (creada.previa) {
    await cambiarEstadoOportunidad({ organizationId, oportunidadId: creada.op.id, destino: estado, actor: input.actor });
  } else {
    await registrarCreada(organizationId, creada.op, input.actor, {
      turno: { inicio: inicio.toISOString(), profesional: profesional.nombre, tipo: tipo.nombre, canal: input.canal },
    });
  }
  const t = creada.t;
  return {
    id: t.id,
    oportunidadId: t.oportunidadId,
    contactId: t.contactId,
    profesionalId: t.profesionalId,
    tipoNombre: t.tipoNombre,
    inicio: t.inicio.toISOString(),
    duracionMinutos: t.duracionMinutos,
    nombre: t.nombre,
    estado,
    sobreturno: t.sobreturno,
  };
}

/**
 * Mueve un turno a otro horario (y, si se pide, a otro profesional). Lo hace
 * una persona del equipo: puede salir del horario de atención, nunca encima
 * de otro turno o de un bloqueo.
 */
export async function reprogramarTurno(
  organizationId: string,
  turnoId: string,
  input: { inicio: string; profesionalId?: string | null }
): Promise<void> {
  const inicio = new Date(input.inicio);
  if (Number.isNaN(inicio.getTime())) throw new TurnoError(422, "invalid_body", "Instante inválido");
  const [t] = await getDb()
    .select({ turno: schema.turno, estado: schema.oportunidad.estado })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.id, turnoId)))
    .limit(1);
  if (!t) throw new TurnoError(404, "not_found", "Ese turno no existe");
  if (!ESTADOS_QUE_OCUPAN.includes(t.estado as EstadoOportunidad) || t.estado === "compro") {
    throw new TurnoError(409, "turno_cerrado", "Ese turno ya está cerrado");
  }
  const config = await leerConfiguracion(organizationId);
  const profesionalId = input.profesionalId ?? t.turno.profesionalId;
  const profesional = config.profesionales.find((p) => p.id === profesionalId);
  if (!profesional) throw new TurnoError(404, "not_found", "Ese profesional no existe");
  const zona = config.ajustes.zonaHoraria;
  const fecha = dayIsoInTz(inicio, zona);
  const fin = new Date(inicio.getTime() + t.turno.duracionMinutos * 60_000);
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`turno:${organizationId}:${profesional.id}:${fecha}`}))`);
    const rango = rangoUtc(fecha, fecha, zona);
    const ocupados = t.turno.sobreturno ? [] : await ocupadosDe(tx, organizationId, profesional.id, rango.desde, rango.hasta, t.turno.id);
    if (ocupados.some((o) => inicio < new Date(o.hasta) && new Date(o.desde) < fin)) {
      throw new TurnoError(409, "sin_lugar", `${profesional.nombre} ya tiene algo en ese horario`);
    }
    await tx
      .update(schema.turno)
      .set({ inicio, profesionalId: profesional.id, updatedAt: new Date() })
      .where(eq(schema.turno.id, t.turno.id));
  });
}

/** El contacto de un turno cargado a mano: el que ya tiene ese teléfono o uno nuevo. */
export async function contactoParaTurno(organizationId: string, input: { nombre: string; telefono?: string | null }): Promise<string> {
  const db = getDb();
  if (input.telefono) {
    const n = normalizarTelefono(input.telefono);
    if (!n.ok) throw new TurnoError(422, "telefono_invalido", "Ese teléfono no parece válido");
    const buscar = () =>
      db
        .select({ id: schema.contact.id })
        .from(schema.contact)
        .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.waIdentity, n.telefono)))
        .limit(1);
    const [existente] = await buscar();
    if (existente) return existente.id;
    const [nuevo] = await db
      .insert(schema.contact)
      .values({ id: newId("contact"), organizationId, name: input.nombre, phone: n.telefono, waIdentity: n.telefono, source: "otro" })
      .onConflictDoNothing()
      .returning({ id: schema.contact.id });
    if (nuevo) return nuevo.id;
    const [ganador] = await buscar();
    if (ganador) return ganador.id;
    throw new TurnoError(409, "contacto", "No se pudo crear el contacto");
  }
  const [nuevo] = await db
    .insert(schema.contact)
    .values({ id: newId("contact"), organizationId, name: input.nombre, waIdentity: `turno:${newId("turno")}`, source: "otro" })
    .returning({ id: schema.contact.id });
  return nuevo!.id;
}

// ─── La agenda: día, semana y mes ───────────────────────────────────────

/** Minutos desde la medianoche del consultorio. */
function minutoEnZona(d: Date, zona: string): number {
  const partes = new Intl.DateTimeFormat("en-GB", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const n = (t: string) => Number(partes.find((p) => p.type === t)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

const horaDeZona = (d: Date, zona: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

const sinCero = (h: string) => h.replace(/^0/, "");

/** Lo que dura de un rato dentro de un día, en minutos del consultorio (recortado a ese día). */
function minutosDentro(desde: Date, hasta: Date, dia: { desde: Date; hasta: Date }, zona: string): { desde: number; hasta: number } {
  const d = desde < dia.desde ? 0 : minutoEnZona(desde, zona);
  const h = hasta >= dia.hasta ? 24 * 60 : minutoEnZona(hasta, zona);
  return { desde: d, hasta: Math.max(d, h) };
}

type TurnoCrudo = {
  t: typeof schema.turno.$inferSelect;
  estado: string;
  motivo: string | null;
  origen: string | null;
  contactoNombre: string;
  telefono: string | null;
};

async function turnosEntre(organizationId: string, desde: Date, hasta: Date): Promise<TurnoCrudo[]> {
  return getDb()
    .select({
      t: schema.turno,
      estado: schema.oportunidad.estado,
      motivo: schema.oportunidad.motivoCierre,
      origen: schema.oportunidad.origen,
      contactoNombre: schema.contact.name,
      telefono: schema.contact.phone,
    })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.contact, eq(schema.contact.id, schema.turno.contactId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(gt(schema.turno.inicio, new Date(desde.getTime() - 1)), lt(schema.turno.inicio, hasta))
      )
    )
    .orderBy(asc(schema.turno.inicio), asc(schema.turno.createdAt));
}

const ocupa = (estado: string) => ESTADOS_QUE_OCUPAN.includes(estado as EstadoOportunidad);

/** Lo que ocupa a un profesional (turnos que ocupan, sin sobreturnos, y bloqueos suyos o del consultorio). */
function ocupadosEnMemoria(profesionalId: string, turnos: readonly TurnoCrudo[], bloqueos: readonly Bloqueo[]): Rato[] {
  return [
    ...turnos
      .filter((x) => x.t.profesionalId === profesionalId && !x.t.sobreturno && ocupa(x.estado))
      .map((x) => ({ desde: x.t.inicio.toISOString(), hasta: new Date(x.t.inicio.getTime() + x.t.duracionMinutos * 60_000).toISOString() })),
    ...bloqueos.filter((b) => b.profesionalId === null || b.profesionalId === profesionalId).map((b) => ({ desde: b.desde, hasta: b.hasta })),
  ];
}

/** El horario de un profesional un día, en minutos: los tramos de su grilla o sus franjas. */
function atencionDelDia(celdas: readonly Celda[], franjas: readonly { start: string; end: string }[], grilla: boolean, zona: string) {
  if (!grilla) {
    const m = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
    return franjas.map((f) => ({ desde: m(f.start), hasta: m(f.end) }));
  }
  const tramos: { desde: number; hasta: number }[] = [];
  for (const c of celdas) {
    const desde = minutoEnZona(new Date(c.inicio), zona);
    const hasta = desde + c.minutos;
    const ultimo = tramos.at(-1);
    if (ultimo && desde <= ultimo.hasta) ultimo.hasta = Math.max(ultimo.hasta, hasta);
    else tramos.push({ desde, hasta });
  }
  return tramos;
}

const aHora = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

function horarioTexto(atencion: readonly { desde: number; hasta: number }[], celdas: readonly Celda[], grilla: boolean): string {
  if (!atencion.length) return "No atiende este día";
  const franjas = atencion.map((a) => `${aHora(a.desde)} a ${aHora(a.hasta)}`).join(" y ");
  if (grilla) return `${franjas} · horarios fijos`;
  const paso = celdas[0]?.minutos;
  return paso ? `${franjas} · cada ${paso} min` : franjas;
}

export type TurnoDelDia = {
  id: string;
  oportunidadId: string;
  contactId: string;
  profesionalId: string;
  nombre: string;
  contactoNombre: string;
  telefono: string | null;
  tipoNombre: string;
  inicio: string;
  hora: string;
  /** v11 — Minutos desde la medianoche del consultorio. */
  desde: number;
  duracionMinutos: number;
  estado: string;
  canal: string;
  notas: string | null;
  sobreturno: boolean;
  origen: string | null;
  /** v11 — Cerrado como ausente (no vino): se ve en la agenda, aunque ya no ocupa. */
  ausente: boolean;
  /** Cuántas veces asistió antes (para saber si es paciente nuevo o de control). */
  visitasAntes: number;
  tipoId: string | null;
  conversationId: string | null;
  /** Turnera: medio de pago y la nota interna con el doctor. */
  medioPago: string | null;
  notaInterna: string | null;
  notaAt: string | null;
  notaRespuesta: string | null;
  respuestaAt: string | null;
};

function tiposParaPantalla(config: Configuracion) {
  return config.tipos.map((t) => ({
    id: t.id,
    nombre: t.nombre,
    duracionMinutos: t.duracionMinutos,
    duraciones: t.duraciones,
    honorarios: t.honorarios,
    honorarioCentavos: t.honorarioCentavos,
    porDefecto: t.porDefecto,
    profesionales: t.profesionales,
  }));
}

/** La ventana de horas que muestra la grilla: lo que atiende cualquiera ese día, más lo que haya fuera, en horas enteras. */
function ventana(minutos: readonly { desde: number; hasta: number }[]): { desde: number; hasta: number } {
  if (!minutos.length) return { desde: 8 * 60, hasta: 18 * 60 };
  const desde = Math.min(...minutos.map((m) => m.desde));
  const hasta = Math.max(...minutos.map((m) => m.hasta));
  return { desde: Math.floor(desde / 60) * 60, hasta: Math.min(24 * 60, Math.ceil(hasta / 60) * 60) };
}

export async function turnosDelDia(organizationId: string, fecha: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new TurnoError(422, "invalid_body", "Fecha inválida");
  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const rango = rangoUtc(fecha, fecha, zona);
  const ahora = new Date();
  const filas = await turnosEntre(organizationId, rango.desde, rango.hasta);

  // Las visitas de cada paciente antes de este día (Asistió).
  const contactos = [...new Set(filas.map((f) => f.t.contactId))];
  const visitas = new Map<string, number>();
  if (contactos.length) {
    const previas = await getDb()
      .select({ contactId: schema.turno.contactId, n: sql<number>`count(*)::int` })
      .from(schema.turno)
      .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
      .where(
        scoped(
          schema.turno.organizationId,
          organizationId,
          and(inArray(schema.turno.contactId, contactos), eq(schema.oportunidad.estado, "compro"), lt(schema.turno.inicio, rango.desde))
        )
      )
      .groupBy(schema.turno.contactId);
    for (const p of previas) visitas.set(p.contactId, p.n);
  }

  const bloqueos = await listarBloqueos(organizationId, rango.desde, rango.hasta);
  const turnos: TurnoDelDia[] = filas.map((f) => ({
    id: f.t.id,
    oportunidadId: f.t.oportunidadId,
    contactId: f.t.contactId,
    profesionalId: f.t.profesionalId,
    nombre: f.t.nombre,
    contactoNombre: f.contactoNombre,
    telefono: f.telefono,
    tipoNombre: f.t.tipoNombre,
    inicio: f.t.inicio.toISOString(),
    hora: horaDeZona(f.t.inicio, zona),
    desde: minutoEnZona(f.t.inicio, zona),
    duracionMinutos: f.t.duracionMinutos,
    estado: f.estado,
    canal: f.t.canal,
    notas: f.t.notas,
    sobreturno: f.t.sobreturno,
    origen: f.origen,
    ausente: esAusente(f.estado, f.motivo),
    visitasAntes: visitas.get(f.t.contactId) ?? 0,
    tipoId: f.t.tipoId,
    conversationId: f.t.conversationId,
    medioPago: f.t.medioPago,
    notaInterna: f.t.notaInterna,
    notaAt: f.t.notaAt?.toISOString() ?? null,
    notaRespuesta: f.t.notaRespuesta,
    respuestaAt: f.t.respuestaAt?.toISOString() ?? null,
  }));
  const diaSemana = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[new Date(`${fecha}T12:00:00Z`).getUTCDay()]!;
  const profesionales = config.profesionales
    .filter((p) => p.activo || turnos.some((t) => t.profesionalId === p.id))
    .map((p) => {
      const agenda = agendaDe(p, config.ajustes.pasoMinutos);
      const celdas = celdasDelDia({ fecha, agenda, zona });
      const grilla = Boolean(p.grilla[diaSemana]?.length);
      const ocupados = ocupadosEnMemoria(p.id, filas, bloqueos);
      const libres = new Set(celdasLibres(celdas, ocupados).map((c) => c.inicio));
      const atencion = atencionDelDia(celdas, p.horario[diaSemana] ?? [], grilla, zona);
      return {
        id: p.id,
        nombre: p.nombre,
        activo: p.activo,
        orden: p.orden,
        franjas: p.horario[diaSemana] ?? [],
        usaGrilla: grilla,
        atencion,
        horarioTexto: horarioTexto(atencion, celdas, grilla),
        celdas: celdas.map((c) => ({
          inicio: c.inicio,
          desde: minutoEnZona(new Date(c.inicio), zona),
          minutos: c.minutos,
          tipos: c.tipos,
          libre: libres.has(c.inicio) && Date.parse(c.inicio) + c.minutos * 60_000 > ahora.getTime(),
        })),
        turnos: turnos.filter((t) => t.profesionalId === p.id),
        bloqueos: bloqueos
          .filter((b) => b.profesionalId === null || b.profesionalId === p.id)
          .map((b) => ({
            ...b,
            desdeHora: horaDeZona(new Date(b.desde), zona),
            hastaHora: horaDeZona(new Date(b.hasta), zona),
            ...((m) => ({ minDesde: m.desde, minHasta: m.hasta }))(minutosDentro(new Date(b.desde), new Date(b.hasta), rango, zona)),
          })),
      };
    });
  const marcas = profesionales.flatMap((p) => [
    ...p.atencion,
    ...p.turnos.map((t) => ({ desde: t.desde, hasta: t.desde + t.duracionMinutos })),
  ]);
  return {
    fecha,
    hoy: dayIsoInTz(ahora, zona),
    ahora: ahora.toISOString(),
    zonaHoraria: zona,
    ventana: ventana(marcas),
    tipos: tiposParaPantalla(config),
    profesionales,
  };
}

/** El lunes de la semana de una fecha. */
function lunesDe(fecha: string): string {
  const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay();
  return addDaysISO(fecha, -((dia + 6) % 7));
}

/** Los días de la semana que se muestran: de lunes a viernes, más sábado y domingo si alguien atiende o hay turnos. */
function diasVisibles(config: Configuracion, conTurnos: ReadonlySet<number>): number[] {
  const finDeSemana = [5, 6].filter((i) => {
    const clave = i === 5 ? "sat" : "sun";
    return conTurnos.has(i) || config.profesionales.some((p) => p.activo && ((p.horario[clave] ?? []).length || p.grilla[clave]?.length));
  });
  return [0, 1, 2, 3, 4, ...finDeSemana];
}

export async function turnosDeLaSemana(organizationId: string, fecha: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new TurnoError(422, "invalid_body", "Fecha inválida");
  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const lunes = lunesDe(fecha);
  const domingo = addDaysISO(lunes, 6);
  const rango = rangoUtc(lunes, domingo, zona);
  const [filas, bloqueos] = await Promise.all([turnosEntre(organizationId, rango.desde, rango.hasta), listarBloqueos(organizationId, rango.desde, rango.hasta)]);
  const conTurnos = new Set(filas.map((f) => (new Date(`${dayIsoInTz(f.t.inicio, zona)}T12:00:00Z`).getUTCDay() + 6) % 7));
  const activos = config.profesionales.filter((p) => p.activo || filas.some((f) => f.t.profesionalId === p.id));
  const dias = diasVisibles(config, conTurnos).map((i) => {
    const dia = addDaysISO(lunes, i);
    const r = rangoUtc(dia, dia, zona);
    const delDia = filas.filter((f) => f.t.inicio >= r.desde && f.t.inicio < r.hasta);
    const diaSemana = (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const)[i]!;
    return {
      fecha: dia,
      profesionales: activos.map((p) => {
        const celdas = celdasDelDia({ fecha: dia, agenda: agendaDe(p, config.ajustes.pasoMinutos), zona });
        const grilla = Boolean(p.grilla[diaSemana]?.length);
        return {
          id: p.id,
          atencion: atencionDelDia(celdas, p.horario[diaSemana] ?? [], grilla, zona),
          turnos: delDia
            .filter((f) => f.t.profesionalId === p.id && (f.estado !== "perdido" || esAusente(f.estado, f.motivo)))
            .map((f) => ({
              id: f.t.id,
              nombre: f.t.nombre,
              desde: minutoEnZona(f.t.inicio, zona),
              minutos: f.t.duracionMinutos,
              estado: f.estado,
              ausente: esAusente(f.estado, f.motivo),
              sobreturno: f.t.sobreturno,
            })),
          bloqueos: bloqueos
            .filter((b) => (b.profesionalId === null || b.profesionalId === p.id) && Date.parse(b.desde) < r.hasta.getTime() && Date.parse(b.hasta) > r.desde.getTime())
            .map((b) => ({ id: b.id, motivo: b.motivo, ...minutosDentro(new Date(b.desde), new Date(b.hasta), r, zona) })),
        };
      }),
    };
  });
  const marcas = dias.flatMap((d) => d.profesionales.flatMap((p) => [...p.atencion, ...p.turnos.map((t) => ({ desde: t.desde, hasta: t.desde + t.minutos }))]));
  return {
    desde: lunes,
    hasta: dias.at(-1)?.fecha ?? addDaysISO(lunes, 4),
    hoy: dayIsoInTz(new Date(), zona),
    ventana: ventana(marcas),
    profesionales: activos.map((p) => ({ id: p.id, nombre: p.nombre, orden: p.orden })),
    dias,
  };
}

/** Un bloqueo en palabras para el mes: «Congreso desde las 12:00». */
function bloqueoEnPalabras(b: Bloqueo, dia: { desde: Date; hasta: Date }, zona: string): string {
  const desde = new Date(b.desde);
  const hasta = new Date(b.hasta);
  const quien = b.motivo?.trim() || "Bloqueado";
  const empiezaAntes = desde <= dia.desde;
  const terminaDespues = hasta >= dia.hasta;
  if (empiezaAntes && terminaDespues) return quien;
  if (empiezaAntes) return `${quien} hasta las ${sinCero(horaDeZona(hasta, zona))}`;
  if (terminaDespues) return `${quien} desde las ${sinCero(horaDeZona(desde, zona))}`;
  return `${quien} de ${sinCero(horaDeZona(desde, zona))} a ${sinCero(horaDeZona(hasta, zona))}`;
}

export async function turnosDelMes(organizationId: string, mes: string) {
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new TurnoError(422, "invalid_body", "Mes inválido (AAAA-MM)");
  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const ahora = new Date();
  const hoy = dayIsoInTz(ahora, zona);
  const primero = `${mes}-01`;
  const ultimo = addDaysISO(`${addDaysISO(primero, 32).slice(0, 7)}-01`, -1);
  const desde = lunesDe(primero);
  const hasta = addDaysISO(lunesDe(ultimo), 6);
  const rango = rangoUtc(desde, hasta, zona);
  const [filas, bloqueos] = await Promise.all([turnosEntre(organizationId, rango.desde, rango.hasta), listarBloqueos(organizationId, rango.desde, rango.hasta)]);
  const conTurnos = new Set(filas.map((f) => (new Date(`${dayIsoInTz(f.t.inicio, zona)}T12:00:00Z`).getUTCDay() + 6) % 7));
  const columnas = diasVisibles(config, conTurnos);
  const activos = config.profesionales.filter((p) => p.activo);
  const semanas = Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000 + 1) / 7;

  const dias = [];
  for (let s = 0; s < semanas; s++) {
    for (const i of columnas) {
      const dia = addDaysISO(desde, s * 7 + i);
      const r = rangoUtc(dia, dia, zona);
      const delDia = filas.filter((f) => f.t.inicio >= r.desde && f.t.inicio < r.hasta);
      const bloqueosDia = bloqueos.filter((b) => Date.parse(b.desde) < r.hasta.getTime() && Date.parse(b.hasta) > r.desde.getTime());
      const feriado = bloqueosDia.find((b) => b.profesionalId === null && Date.parse(b.desde) <= r.desde.getTime() && Date.parse(b.hasta) >= r.hasta.getTime());
      const pasado = dia < hoy;
      dias.push({
        fecha: dia,
        delMes: dia.slice(0, 7) === mes,
        feriado: feriado ? feriado.motivo?.trim() || "Feriado" : null,
        profesionales: feriado
          ? []
          : activos.map((p) => {
              const celdas = celdasDelDia({ fecha: dia, agenda: agendaDe(p, config.ajustes.pasoMinutos), zona });
              const suyos = bloqueosDia.filter((b) => b.profesionalId === null || b.profesionalId === p.id);
              const sinBloqueo = celdasLibres(celdas, suyos.map((b) => ({ desde: b.desde, hasta: b.hasta })));
              const ocupados = ocupadosEnMemoria(p.id, delDia, suyos);
              const dados = delDia.filter((f) => f.t.profesionalId === p.id && ocupa(f.estado)).length;
              const minimo = dia === hoy ? ahora : undefined;
              // Hoy, cuando ya pasaron todos sus lugares, no hay libres que contar.
              const terminado = celdas.every((c) => minimo && Date.parse(c.inicio) < minimo.getTime());
              const libres = pasado || terminado ? null : celdasLibres(celdas, ocupados, minimo).length;
              // Los tipos que entran en menos de la mitad de los horarios fijos (la primera vez): cuántos quedan.
              const escasos = pasado || terminado
                ? []
                : config.tipos
                    .filter((t) => {
                      if (!daElTipo(t, p.id) || !celdas.some((c) => c.tipos.length)) return false;
                      const admiten = celdas.filter((c) => !c.tipos.length || c.tipos.includes(t.id)).length;
                      return admiten * 2 < celdas.length;
                    })
                    .map((t) => ({
                      nombre: t.nombre,
                      n: iniciosDelDia({
                        fecha: dia,
                        horario: p.horario,
                        grilla: p.grilla,
                        tipoId: t.id,
                        zona,
                        pasoMinutos: p.pasoMinutos ?? config.ajustes.pasoMinutos,
                        duracionMinutos: duracionCon(t, p.id),
                      }).filter((ini) => {
                        if (minimo && Date.parse(ini) < minimo.getTime()) return false;
                        const fin = Date.parse(ini) + duracionCon(t, p.id) * 60_000;
                        return !ocupados.some((o) => Date.parse(ini) < Date.parse(o.hasta) && Date.parse(o.desde) < fin);
                      }).length,
                    }));
              const bloqueo = suyos[0] ? bloqueoEnPalabras(suyos[0], r, zona) : null;
              return { id: p.id, atiende: celdas.length > 0, capacidad: sinBloqueo.length, dados, libres, escasos, bloqueo };
            }),
      });
    }
  }
  return {
    mes,
    hoy,
    columnas,
    profesionales: activos.map((p) => ({ id: p.id, nombre: p.nombre, orden: p.orden })),
    dias,
  };
}

/** v11 — Los próximos turnos libres para darlos a mano: sin aviso mínimo y mirando hasta 90 días. */
export async function proximosLibres(organizationId: string, input: { tipoId: string; profesionalId: string | null; cuantos: number; ahora?: Date }) {
  const config = await leerConfiguracion(organizationId);
  const tipo = config.tipos.find((t) => t.id === input.tipoId);
  if (!tipo) throw new TurnoError(404, "not_found", "Ese tipo de consulta no existe");
  const ids = input.profesionalId ? [input.profesionalId] : config.profesionales.filter((p) => p.activo).map((p) => p.id);
  const ahora = input.ahora ?? new Date();
  const zona = config.ajustes.zonaHoraria;
  const hoy = dayIsoInTz(ahora, zona);
  // De a dos semanas, hasta juntar los pedidos: casi siempre alcanza con la primera vuelta.
  const out: { inicio: string; profesionalId: string; duracionMinutos: number }[] = [];
  for (let desde = hoy, vuelta = 0; out.length < input.cuantos && vuelta < 7; desde = addDaysISO(desde, 14), vuelta++) {
    const libres = await huecosLibres(organizationId, {
      config,
      profesionalIds: ids,
      tipo,
      desdeFecha: desde,
      hastaFecha: addDaysISO(desde, 13),
      ahora,
      equipo: { horizonteDias: 98 },
    });
    out.push(...libres.slice(0, input.cuantos - out.length));
  }
  return out;
}

// ─── El estado del turno ────────────────────────────────────────────────

export const ACCIONES_TURNO = ["confirmar", "asistio", "ausente", "cancelar", "deshacer"] as const;
export type AccionTurno = (typeof ACCIONES_TURNO)[number];

const DESTINO: Record<AccionTurno, EstadoOportunidad> = {
  confirmar: "reservo",
  asistio: "compro",
  ausente: "perdido",
  cancelar: "perdido",
  deshacer: "reservo",
};

/**
 * v11 — Un ausente se cierra como perdido con este motivo: la agenda lo sigue
 * mostrando (distinto de un cancelado, que libera el horario y desaparece) y
 * Resultados lo cuenta como ausentismo.
 */
export const MOTIVO_AUSENTE = "No asistió al turno";
export const MOTIVO_CANCELADO = "Canceló el turno";

/** ¿Es un ausente? El de siempre (`no_calificado`) o el perdido con su motivo. */
export const esAusente = (estado: string, motivo: string | null) =>
  estado === "no_calificado" || (estado === "perdido" && motivo === MOTIVO_AUSENTE);

/**
 * v11 — Confirmar, Asistió, Ausente, Cancelar y Deshacer desde la agenda. El
 * estado vive en la oportunidad; Deshacer un Ausente o un Cancelado vuelve a
 * ocupar el horario, así que se fija antes que siga libre.
 */
export async function cambiarEstadoTurno(organizationId: string, turnoId: string, accion: AccionTurno, actor: Actor) {
  const [t] = await getDb()
    .select({ turno: schema.turno, estado: schema.oportunidad.estado, motivo: schema.oportunidad.motivoCierre })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.id, turnoId)))
    .limit(1);
  if (!t) throw new TurnoError(404, "not_found", "Ese turno no existe");
  if (accion === "confirmar" && t.estado !== "visito") throw new TurnoError(409, "estado", "Ese turno no está en Preagenda");
  if (accion === "deshacer" && !(t.estado === "compro" || esAusente(t.estado, t.motivo))) {
    throw new TurnoError(409, "estado", "No hay nada que deshacer");
  }
  const vuelveAOcupar = !ocupa(t.estado) && ocupa(DESTINO[accion]) && !t.turno.sobreturno;
  if (vuelveAOcupar) {
    const { zonaHoraria } = await leerAjustes(organizationId);
    const fecha = dayIsoInTz(t.turno.inicio, zonaHoraria);
    const rango = rangoUtc(fecha, fecha, zonaHoraria);
    const fin = new Date(t.turno.inicio.getTime() + t.turno.duracionMinutos * 60_000);
    const ocupados = await ocupadosDe(getDb(), organizationId, t.turno.profesionalId, rango.desde, rango.hasta, t.turno.id);
    if (ocupados.some((o) => t.turno.inicio < new Date(o.hasta) && new Date(o.desde) < fin)) {
      throw new TurnoError(409, "sin_lugar", "Ese horario ya se dio a otro paciente: reprogramalo o dalo como sobreturno");
    }
  }
  // v11 — Asistió: queda el importe con el valor de ese día (si el tipo sigue existiendo).
  if (accion === "asistio" || accion === "deshacer") {
    let importe: number | null = null;
    if (accion === "asistio" && t.turno.tipoId) {
      const [tipo] = await getDb()
        .select({ honorarioCentavos: schema.turnoTipo.honorarioCentavos, honorarios: schema.turnoTipo.honorarios })
        .from(schema.turnoTipo)
        .where(scoped(schema.turnoTipo.organizationId, organizationId, eq(schema.turnoTipo.id, t.turno.tipoId)))
        .limit(1);
      importe = tipo ? honorarioCon(tipo, t.turno.profesionalId) : null;
    }
    await getDb().update(schema.turno).set({ importeCentavos: importe }).where(eq(schema.turno.id, t.turno.id));
  }
    const motivoCierre = accion === "ausente" ? MOTIVO_AUSENTE : accion === "cancelar" ? MOTIVO_CANCELADO : undefined;
  const fila = await cambiarEstadoOportunidad({ organizationId, oportunidadId: t.turno.oportunidadId, destino: DESTINO[accion], actor, motivoCierre });
  return { estado: fila?.estado ?? DESTINO[accion], contactId: t.turno.contactId };
}

/** El turno de una oportunidad (para mostrarlo en su página). */
export async function turnoDeOportunidad(organizationId: string, oportunidadId: string) {
  const [t] = await getDb()
    .select()
    .from(schema.turno)
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.oportunidadId, oportunidadId)))
    .limit(1);
  return t ?? null;
}

/**
 * Los datos de un turno que se corrigen sin moverlo: a nombre de quién, el
 * tipo, la nota, y lo de la Turnera (medio de pago y la nota interna con el
 * doctor y su respuesta). Lo que no viene no se toca; un texto vacío borra.
 */
export async function actualizarDatosTurno(
  organizationId: string,
  turnoId: string,
  input: {
    nombre?: string;
    tipoId?: string;
    notas?: string | null;
    medioPago?: "efectivo" | "transferencia" | null;
    notaInterna?: string | null;
    notaRespuesta?: string | null;
  }
): Promise<void> {
  const db = getDb();
  const [t] = await db
    .select({ id: schema.turno.id })
    .from(schema.turno)
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.id, turnoId)))
    .limit(1);
  if (!t) throw new TurnoError(404, "not_found", "Turno no encontrado");
  const limpio = (v: string | null | undefined) => (v == null ? null : v.trim() || null);
  const set: Partial<typeof schema.turno.$inferInsert> = { updatedAt: new Date() };
  if (input.nombre !== undefined) {
    const n = input.nombre.trim();
    if (!n) throw new TurnoError(422, "invalid_body", "El nombre no puede quedar vacío");
    set.nombre = n.slice(0, 120);
  }
  if (input.tipoId !== undefined) {
    const config = await leerConfiguracion(organizationId);
    const tipo = config.tipos.find((x) => x.id === input.tipoId);
    if (!tipo) throw new TurnoError(422, "tipo_inexistente", "Ese tipo de consulta no existe");
    set.tipoId = tipo.id;
    set.tipoNombre = tipo.nombre;
  }
  if (input.notas !== undefined) set.notas = limpio(input.notas)?.slice(0, 500) ?? null;
  if (input.medioPago !== undefined) set.medioPago = input.medioPago;
  if (input.notaInterna !== undefined) {
    set.notaInterna = limpio(input.notaInterna)?.slice(0, 1000) ?? null;
    set.notaAt = set.notaInterna ? new Date() : null;
    // Una nota nueva espera una respuesta nueva.
    set.notaRespuesta = null;
    set.respuestaAt = null;
  }
  if (input.notaRespuesta !== undefined) {
    set.notaRespuesta = limpio(input.notaRespuesta)?.slice(0, 1000) ?? null;
    set.respuestaAt = set.notaRespuesta ? new Date() : null;
  }
  await db.update(schema.turno).set(set).where(and(eq(schema.turno.id, turnoId), eq(schema.turno.organizationId, organizationId)));
}
