import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { HorarioSemanal } from "@/lib/db/turnos-tables";
import { scoped } from "@/lib/db/tenant";
import { normalizarTelefono } from "@/lib/telefono";
import { addDaysISO, dayIsoInTz, isValidTimeZone, zonedWallClockToUtc } from "@/lib/time/slots";
import {
  daElTipo,
  horizonte,
  iniciosLibres,
  normalizarHorario,
  normalizarNombre,
  problemasDeHorario,
  repartir,
  type InicioConProfesional,
  type Rato,
} from "@/lib/turnos";
import { ESTADOS_ABIERTOS, ESTADOS_ABIERTOS_LISTA, type EstadoOportunidad } from "@/lib/ventas";
import { cambiarEstadoOportunidad, registrarCreada, type Actor } from "@/server/oportunidad-historial";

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
});
export type AjustesTurnos = z.infer<typeof ajustesSchema>;

const profesionalSchema = z.object({
  id: z.string().min(1).max(40).nullable().optional(),
  nombre: z.string().trim().min(1).max(80),
  especialidad: textoOpcional(80),
  horario: z.record(z.string(), z.unknown()),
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
};

export type Profesional = {
  id: string;
  nombre: string;
  especialidad: string | null;
  horario: HorarioSemanal;
  activo: boolean;
  orden: number;
};

export type Tipo = {
  id: string;
  nombre: string;
  duracionMinutos: number;
  honorarioCentavos: number | null;
  porDefecto: boolean;
  /** Ids. */
  profesionales: string[];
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
    orden: f.orden,
  }));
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
  for (const p of c.profesionales) {
    const problemas = problemasDeHorario(p.horario);
    if (problemas.length) throw new TurnoError(422, "horario", `${p.nombre}: ${problemas[0]}`);
  }
  const nombresNuevos = new Set(c.profesionales.map((p) => p.nombre));
  for (const t of c.tipos) {
    const falta = t.profesionales.find((n) => !nombresNuevos.has(n));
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
    for (const [orden, t] of c.tipos.entries()) {
      const datos = {
        nombre: t.nombre,
        duracionMinutos: t.duracionMinutos,
        honorarioCentavos: t.honorarioCentavos ?? null,
        porDefecto: orden === indiceDefecto,
        profesionales: t.profesionales.map((n) => idDeNombre.get(n)!).filter(Boolean),
        orden,
        updatedAt: new Date(),
      };
      if (t.id && tiposPorId.has(t.id)) {
        await tx
          .update(schema.turnoTipo)
          .set(datos)
          .where(scoped(schema.turnoTipo.organizationId, organizationId, eq(schema.turnoTipo.id, t.id)));
      } else {
        await tx.insert(schema.turnoTipo).values({ id: newId("turnoTipo"), organizationId, ...datos });
      }
    }
  });
}

/** La configuración para la pantalla: los tipos dicen sus profesionales por nombre. */
export async function configuracionParaPantalla(organizationId: string) {
  const c = await leerConfiguracion(organizationId);
  const nombre = new Map(c.profesionales.map((p) => [p.id, p.nombre]));
  return {
    ajustes: c.ajustes,
    profesionales: c.profesionales,
    tipos: c.tipos.map((t) => ({ ...t, profesionales: t.profesionales.map((id) => nombre.get(id)).filter((n): n is string => !!n) })),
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
  exceptoTurno?: string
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
  }
): Promise<InicioConProfesional[]> {
  const { ajustes } = input.config;
  const { hoy, hasta } = horizonte(input.ahora, ajustes.zonaHoraria, ajustes.anticipacionDias);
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
        zona: ajustes.zonaHoraria,
        pasoMinutos: ajustes.pasoMinutos,
        duracionMinutos: input.tipo.duracionMinutos,
        ahora: input.ahora,
        avisoMinutos: ajustes.avisoMinutos,
        ocupados: await ocupadosDe(getDb(), organizationId, p.id, rango.desde, rango.hasta),
      }),
    }))
  );
  const carga = candidatos.length > 1 ? await cargaPorDia(organizationId, rango.desde, rango.hasta, ajustes.zonaHoraria) : new Map<string, number>();
  return repartir(porProfesional, (id, inicio) => carga.get(`${id}|${dayIsoInTz(new Date(inicio), ajustes.zonaHoraria)}`) ?? 0);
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
  const fin = new Date(inicio.getTime() + tipo.duracionMinutos * 60_000);
  const ahora = input.ahora ?? new Date();

  const creada = await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`turno:${organizationId}:${profesional.id}:${fecha}`}))`);
    const rango = rangoUtc(fecha, fecha, zona);
    const ocupados = await ocupadosDe(tx, organizationId, profesional.id, rango.desde, rango.hasta);
    if (input.forzarHorario) {
      const pisa = ocupados.some((o) => inicio < new Date(o.hasta) && new Date(o.desde) < fin);
      if (pisa) throw new TurnoError(409, "sin_lugar", `${profesional.nombre} ya tiene algo en ese horario`);
    } else {
      const { hasta } = horizonte(ahora, zona, config.ajustes.anticipacionDias);
      const libres =
        fecha > hasta
          ? []
          : iniciosLibres({
              desdeFecha: fecha,
              hastaFecha: fecha,
              horario: profesional.horario,
              zona,
              pasoMinutos: config.ajustes.pasoMinutos,
              duracionMinutos: tipo.duracionMinutos,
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
    const [previa] = await tx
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
    const [op] = previa
      ? [previa.op]
      : await tx
          .insert(schema.oportunidad)
          .values({ id: newId("oportunidad"), organizationId, nombre: input.nombre, contactId: input.contactId, estado: "reservo" })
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
        duracionMinutos: tipo.duracionMinutos,
        nombre: input.nombre,
        canal: input.canal,
        notas: input.notas ?? null,
      })
      .returning();
    return { op: op!, t: t!, previa: Boolean(previa) };
  });

  if (creada.previa) {
    await cambiarEstadoOportunidad({ organizationId, oportunidadId: creada.op.id, destino: "reservo", actor: input.actor });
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
    const ocupados = await ocupadosDe(tx, organizationId, profesional.id, rango.desde, rango.hasta, t.turno.id);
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

// ─── La vista del día ───────────────────────────────────────────────────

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
  duracionMinutos: number;
  estado: string;
  canal: string;
  notas: string | null;
  /** Cuántas veces asistió antes (para saber si es paciente nuevo o de control). */
  visitasAntes: number;
};

export async function turnosDelDia(organizationId: string, fecha: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new TurnoError(422, "invalid_body", "Fecha inválida");
  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const rango = rangoUtc(fecha, fecha, zona);
  const filas = await getDb()
    .select({
      t: schema.turno,
      estado: schema.oportunidad.estado,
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
        and(gt(schema.turno.inicio, new Date(rango.desde.getTime() - 1)), lt(schema.turno.inicio, rango.hasta))
      )
    )
    .orderBy(asc(schema.turno.inicio), asc(schema.turno.createdAt));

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
  const horaDe = (d: Date) =>
    new Intl.DateTimeFormat("es-AR", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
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
    hora: horaDe(f.t.inicio),
    duracionMinutos: f.t.duracionMinutos,
    estado: f.estado,
    canal: f.t.canal,
    notas: f.t.notas,
    visitasAntes: visitas.get(f.t.contactId) ?? 0,
  }));
  const diaSemana = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[new Date(`${fecha}T12:00:00Z`).getUTCDay()]!;
  return {
    fecha,
    hoy: dayIsoInTz(new Date(), zona),
    zonaHoraria: zona,
    tipos: config.tipos.map((t) => ({ id: t.id, nombre: t.nombre, duracionMinutos: t.duracionMinutos, porDefecto: t.porDefecto, profesionales: t.profesionales })),
    profesionales: config.profesionales
      .filter((p) => p.activo || turnos.some((t) => t.profesionalId === p.id))
      .map((p) => ({
        id: p.id,
        nombre: p.nombre,
        activo: p.activo,
        franjas: p.horario[diaSemana] ?? [],
        turnos: turnos.filter((t) => t.profesionalId === p.id),
        bloqueos: bloqueos
          .filter((b) => b.profesionalId === null || b.profesionalId === p.id)
          .map((b) => ({ ...b, desdeHora: horaDe(new Date(b.desde)), hastaHora: horaDe(new Date(b.hasta)) })),
      })),
  };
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
