import { eq, gte, lt, sql } from "drizzle-orm";
import { comparable, type Comparable } from "@/lib/analytics";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { median, type ResolvedPeriod } from "./period";
import { notLabContact } from "./shared";

/**
 * v11 — Resultados de un consultorio: consultas nuevas, turnos dados, cuántos
 * vinieron, el ausentismo y lo cobrado; por doctor; y de dónde llegaron las
 * consultas mes a mes (los últimos seis, sin importar el rango).
 */

export type TurnosResultadosDto = {
  consultas: Comparable;
  turnosDados: Comparable;
  /** Turnos con fecha en el período que ya pasaron (cerrados como asiste o ausente). */
  pasados: number;
  vinieron: Comparable;
  ausentes: number;
  /** Ausentes sobre (vinieron + ausentes), en %; null sin base. */
  ausentismo: number | null;
  cobradoCentavos: Comparable;
  /** Mediana, en minutos, desde el primer mensaje del paciente hasta la primera respuesta (IA o recepción); null sin casos. */
  primeraRespuestaMin: number | null;
  porDoctor: { nombre: string; turnos: number; vinieron: number; ausentes: number; cobradoCentavos: number }[];
  origenPorMes: { mes: string; origenes: { origen: string; n: number }[] }[];
};

const MOTIVO_AUSENTE = "No asistió al turno";
const esAusente = sql`(${schema.oportunidad.estado} = 'no_calificado' or (${schema.oportunidad.estado} = 'perdido' and ${schema.oportunidad.motivoCierre} = ${MOTIVO_AUSENTE}))`;

async function numeros(org: string, desde: Date, hasta: Date) {
  const db = getDb();
  const [consultas] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.oportunidad)
    .where(
      scoped(
        schema.oportunidad.organizationId,
        org,
        gte(schema.oportunidad.createdAt, desde),
        lt(schema.oportunidad.createdAt, hasta),
        notLabContact(schema.oportunidad.contactId)
      )
    );
  const [dados] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.turno)
    .where(scoped(schema.turno.organizationId, org, gte(schema.turno.createdAt, desde), lt(schema.turno.createdAt, hasta), notLabContact(schema.turno.contactId)));
  const doctores = await db
    .select({
      nombre: schema.turnoProfesional.nombre,
      turnos: sql<number>`count(*)`.mapWith(Number),
      vinieron: sql<number>`count(*) filter (where ${schema.oportunidad.estado} = 'compro')`.mapWith(Number),
      ausentes: sql<number>`count(*) filter (where ${esAusente})`.mapWith(Number),
      cobrado: sql<number>`coalesce(sum(${schema.turno.importeCentavos}) filter (where ${schema.oportunidad.estado} = 'compro'), 0)`.mapWith(Number),
    })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
    .where(scoped(schema.turno.organizationId, org, gte(schema.turno.inicio, desde), lt(schema.turno.inicio, hasta), notLabContact(schema.turno.contactId)))
    .groupBy(schema.turnoProfesional.nombre, schema.turnoProfesional.orden)
    .orderBy(schema.turnoProfesional.orden);
  const suma = (k: "vinieron" | "ausentes" | "cobrado" | "turnos") => doctores.reduce((a, d) => a + d[k], 0);
  return {
    consultas: consultas?.n ?? 0,
    dados: dados?.n ?? 0,
    vinieron: suma("vinieron"),
    ausentes: suma("ausentes"),
    cobrado: suma("cobrado"),
    doctores,
  };
}

/** Mediana del tiempo hasta la primera respuesta, de los chats que empezaron en el período. */
async function primeraRespuesta(org: string, desde: Date, hasta: Date): Promise<number | null> {
  const c = schema.conversation;
  const primerEntrante = sql`(select min(m1."created_at") from "message" m1 where m1."conversation_id" = ${c.id} and m1."direction" = 'in')`;
  const filas = await getDb()
    .select({
      segundos: sql<number | null>`extract(epoch from (
        (select min(m2."created_at") from "message" m2
          where m2."conversation_id" = ${c.id} and m2."direction" = 'out' and m2."created_at" > ${primerEntrante})
        - ${primerEntrante}))`,
    })
    .from(c)
    .where(scoped(c.organizationId, org, sql`${c.isTest} = false`, gte(c.createdAt, desde), lt(c.createdAt, hasta), notLabContact(c.contactId)));
  const v = filas.map((f) => (f.segundos === null ? null : Number(f.segundos))).filter((x): x is number => x !== null && x >= 0);
  const m = median(v);
  return m === null ? null : Math.round(m / 60);
}

async function origenPorMes(org: string, zona: string, ahora: Date) {
  const mes = sql<string>`to_char(date_trunc('month', ${schema.oportunidad.createdAt} at time zone ${zona}), 'YYYY-MM')`;
  const desde = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth() - 5, 1));
  const filas = await getDb()
    .select({ mes, origen: sql<string>`coalesce(${schema.oportunidad.origen}, 'Sin origen')`, n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.oportunidad)
    .where(scoped(schema.oportunidad.organizationId, org, gte(schema.oportunidad.createdAt, desde)))
    // Por posición: el mes lleva la zona como parámetro y repetido no lo reconoce como el mismo.
    .groupBy(sql`1, 2`)
    .orderBy(sql`1`);
  const meses = new Map<string, { origen: string; n: number }[]>();
  for (const f of filas) meses.set(f.mes, [...(meses.get(f.mes) ?? []), { origen: f.origen, n: f.n }]);
  return [...meses.entries()].map(([m, origenes]) => ({ mes: m, origenes: origenes.sort((a, b) => b.n - a.n) }));
}

export async function turnosDelPeriodo(org: string, p: ResolvedPeriod, ahora = new Date()): Promise<TurnosResultadosDto> {
  const [actual, antes, meses, respuesta] = await Promise.all([
    numeros(org, p.start, p.end),
    numeros(org, p.previousStart, p.previousEnd),
    origenPorMes(org, p.timezone, ahora),
    primeraRespuesta(org, p.start, p.end),
  ]);
  const base = actual.vinieron + actual.ausentes;
  return {
    consultas: comparable(actual.consultas, antes.consultas),
    turnosDados: comparable(actual.dados, antes.dados),
    pasados: base,
    vinieron: comparable(actual.vinieron, antes.vinieron),
    ausentes: actual.ausentes,
    ausentismo: base ? Math.round((actual.ausentes / base) * 100) : null,
    cobradoCentavos: comparable(actual.cobrado, antes.cobrado),
    primeraRespuestaMin: respuesta,
    porDoctor: actual.doctores.map((d) => ({ nombre: d.nombre, turnos: d.turnos, vinieron: d.vinieron, ausentes: d.ausentes, cobradoCentavos: d.cobrado })),
    origenPorMes: meses,
  };
}
