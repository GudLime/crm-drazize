import { and, asc, eq, gte, ilike, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, dayIsoInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { fechaLarga } from "@/lib/reservas-agente";
import { esCierre } from "@/lib/filtros-bandeja";
import { countVariables } from "@/lib/templates";
import { sendTemplate } from "@/server/whatsapp/templates";
import { leerAjustes } from "./servicio";

/**
 * v11 — La pantalla Hoy: lo que la recepción tiene que mover en el día. Las
 * preagendas que dio la IA para confirmar y las confirmaciones de los turnos
 * de mañana (por plantilla, cuando Meta la apruebe). Los turnos de hoy los
 * trae la agenda. Los chats sin responder viven en la Bandeja.
 */

/** Medianoche de una fecha del consultorio, en UTC. */
function medianoche(fecha: string, zona: string): Date {
  return zonedWallClockToUtc(fecha, "00:00", zona) ?? new Date(`${fecha}T03:00:00Z`);
}

export type PreagendaHoy = {
  turnoId: string;
  oportunidadId: string;
  contactId: string;
  conversationId: string | null;
  nombre: string;
  profesional: string;
  tipo: string;
  inicio: string;
  porLaIa: boolean;
};

export type ConfirmacionManiana = {
  turnoId: string;
  nombre: string;
  profesional: string;
  hora: string;
  estado: string;
  conversationId: string | null;
  enviada: boolean;
};

export type EstadoPlantilla =
  | { estado: "sin_plantilla" }
  | { estado: "no_existe"; nombre: string }
  | { estado: "pendiente"; nombre: string; status: string }
  | { estado: "lista"; nombre: string; templateId: string; variables: number };

export type HoyDto = {
  fecha: string;
  manana: string;
  preagendas: PreagendaHoy[];
  confirmaciones: ConfirmacionManiana[];
  plantilla: EstadoPlantilla;
  /** Primeras consultas sin origen (30 días atrás en adelante): lo que se cobra por resultado. */
  sinOrigen: SinOrigen[];
  /** Chats de Google Ads o de la web que esperan respuesta, con la ventana de 24 h abierta. */
  anunciosSinResponder: AnuncioSinResponder[];
};

export type AnuncioSinResponder = {
  conversationId: string;
  contactId: string;
  nombre: string;
  origen: string;
  ultimoMensaje: string;
  /** Cuándo se cierra la ventana de 24 h de WhatsApp. */
  vence: string;
};

const VENTANA_MS = 24 * 3_600_000;
/** Lo que se le deja a la IA antes de mostrarlo, como en la Bandeja. */
const ESPERA_IA_MS = 3 * 60_000;

/**
 * Los que escribieron desde un anuncio de Google o desde la web y esperan
 * respuesta: el último mensaje es del paciente, la ventana de WhatsApp sigue
 * abierta y la IA no lo está contestando. Los que vencen antes, primero.
 */
async function anunciosSinResponder(organizationId: string, ahora: Date): Promise<AnuncioSinResponder[]> {
  const desde = new Date(ahora.getTime() - VENTANA_MS);
  const espera = new Date(ahora.getTime() - ESPERA_IA_MS);
  const filas = (await getDb().execute(sql`
    select c.id as "conversationId", c.contact_id as "contactId", ct.name as nombre, c.last_inbound_at as "ultimo",
      (select m.text from message m where m.conversation_id = c.id order by m.created_at desc limit 1) as texto,
      coalesce(
        (select 'Google Ads' from lead_web l where l.contact_id = c.contact_id and l.organization_id = c.organization_id
           and (l.gclid is not null or l.gbraid is not null or l.wbraid is not null or l.origen = 'Google Ads') limit 1),
        (select o.origen from oportunidad o where o.contact_id = c.contact_id and o.organization_id = c.organization_id
           and o.origen in ('Google Ads', 'Página Web') order by (o.origen = 'Google Ads') desc limit 1),
        (select 'Página Web' from lead_web l where l.contact_id = c.contact_id and l.organization_id = c.organization_id limit 1)
      ) as origen
    from conversation c
    join contact ct on ct.id = c.contact_id
    where c.organization_id = ${organizationId}
      and c.is_test = false
      and c.last_inbound_at is not null
      and c.last_inbound_at > ${desde.toISOString()}::timestamp
      and c.last_inbound_at >= coalesce(c.last_message_at, c.last_inbound_at)
      and (c.handoff_at is not null or c.ai_enabled = false or c.last_inbound_at <= ${espera.toISOString()}::timestamp)
    order by c.last_inbound_at asc
    limit 200
  `)) as unknown as Array<{ conversationId: string; contactId: string; nombre: string; ultimo: Date | string; origen: string | null; texto: string | null }>;
  return filas
    // Un «gracias» o un «ok» que cierra la charla no espera respuesta.
    .filter((f) => f.origen && !esCierre(f.texto))
    .map((f) => {
      const ultimo = new Date(f.ultimo instanceof Date ? f.ultimo : `${String(f.ultimo).replace(" ", "T")}Z`);
      return {
        conversationId: f.conversationId,
        contactId: f.contactId,
        nombre: f.nombre,
        origen: f.origen!,
        ultimoMensaje: ultimo.toISOString(),
        vence: new Date(ultimo.getTime() + VENTANA_MS).toISOString(),
      };
    });
}

export type SinOrigen = {
  turnoId: string;
  oportunidadId: string;
  contactId: string;
  conversationId: string | null;
  nombre: string;
  profesional: string;
  inicio: string;
};

/** Las primeras consultas sin origen, de los últimos 30 días en adelante (no canceladas). */
async function primerasSinOrigen(organizationId: string, desde: Date): Promise<SinOrigen[]> {
  const filas = await getDb()
    .select({ t: schema.turno, profesional: schema.turnoProfesional.nombre })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(
          gte(schema.turno.inicio, desde),
          ilike(schema.turno.tipoNombre, "%primera%"),
          isNull(schema.oportunidad.origen),
          inArray(schema.oportunidad.estado, ["visito", "reservo", "compro"])
        )
      )
    )
    .orderBy(asc(schema.turno.inicio))
    .limit(200);
  return filas.map(({ t, profesional }) => ({
    turnoId: t.id,
    oportunidadId: t.oportunidadId,
    contactId: t.contactId,
    conversationId: t.conversationId,
    nombre: t.nombre,
    profesional,
    inicio: t.inicio.toISOString(),
  }));
}

/** Los turnos que siguen en Preagenda, de hoy en adelante. */
async function preagendas(organizationId: string, desde: Date): Promise<PreagendaHoy[]> {
  return turnosAbiertosDesde(organizationId, desde, ["visito"], 50);
}

/** v11 — Los turnos abiertos (Preagenda o Confirmado) de hoy en adelante, para el tablero de Turnos. */
export async function turnosAbiertos(organizationId: string, ahora = new Date()): Promise<(PreagendaHoy & { estado: string })[]> {
  const zona = (await leerAjustes(organizationId)).zonaHoraria;
  return turnosAbiertosDesde(organizationId, medianoche(dayIsoInTz(ahora, zona), zona), ["visito", "reservo"], 500);
}

async function turnosAbiertosDesde(
  organizationId: string,
  desde: Date,
  estados: ("visito" | "reservo")[],
  limite: number
): Promise<(PreagendaHoy & { estado: string })[]> {
  const filas = await getDb()
    .select({ t: schema.turno, profesional: schema.turnoProfesional.nombre, estado: schema.oportunidad.estado })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
    .where(scoped(schema.turno.organizationId, organizationId, and(inArray(schema.oportunidad.estado, estados), gte(schema.turno.inicio, desde))))
    .orderBy(asc(schema.turno.inicio))
    .limit(limite);
  return filas.map(({ t, profesional, estado }) => ({
    estado,
    turnoId: t.id,
    oportunidadId: t.oportunidadId,
    contactId: t.contactId,
    conversationId: t.conversationId,
    nombre: t.nombre,
    profesional,
    tipo: t.tipoNombre,
    inicio: t.inicio.toISOString(),
    porLaIa: t.canal === "whatsapp",
  }));
}

async function turnosDeManiana(organizationId: string, manana: string, zona: string): Promise<ConfirmacionManiana[]> {
  const desde = medianoche(manana, zona);
  const hasta = medianoche(addDaysISO(manana, 1), zona);
  const filas = await getDb()
    .select({ t: schema.turno, estado: schema.oportunidad.estado, profesional: schema.turnoProfesional.nombre })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .innerJoin(schema.turnoProfesional, eq(schema.turnoProfesional.id, schema.turno.profesionalId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(gte(schema.turno.inicio, desde), lt(schema.turno.inicio, hasta), inArray(schema.oportunidad.estado, ["visito", "reservo"]))
      )
    )
    .orderBy(asc(schema.turno.inicio));
  const fmt = new Intl.DateTimeFormat("es-AR", { timeZone: zona, hour: "2-digit", minute: "2-digit", hour12: false });
  return filas.map(({ t, estado, profesional }) => ({
    turnoId: t.id,
    nombre: t.nombre,
    profesional,
    hora: fmt.format(t.inicio),
    estado,
    conversationId: t.conversationId,
    enviada: Boolean(t.confirmacionEnviadaAt),
  }));
}

/** Si la plantilla de confirmación está cargada y aprobada en Meta. */
async function estadoPlantilla(organizationId: string, nombre: string | null): Promise<EstadoPlantilla> {
  if (!nombre?.trim()) return { estado: "sin_plantilla" };
  const filas = await getDb()
    .select({ id: schema.template.id, status: schema.template.status, body: schema.template.body })
    .from(schema.template)
    .where(scoped(schema.template.organizationId, organizationId, eq(schema.template.name, nombre.trim())));
  const aprobada = filas.find((f) => f.status === "approved");
  if (aprobada) return { estado: "lista", nombre, templateId: aprobada.id, variables: countVariables(aprobada.body) };
  if (filas[0]) return { estado: "pendiente", nombre, status: filas[0].status };
  return { estado: "no_existe", nombre };
}

export async function leerHoy(organizationId: string, ahora = new Date()): Promise<HoyDto> {
  const ajustes = await leerAjustes(organizationId);
  const zona = ajustes.zonaHoraria;
  const fecha = dayIsoInTz(ahora, zona);
  const manana = addDaysISO(fecha, 1);
  const [pre, conf, plantilla, sinOrigen, anuncios] = await Promise.all([
    preagendas(organizationId, medianoche(fecha, zona)),
    turnosDeManiana(organizationId, manana, zona),
    estadoPlantilla(organizationId, ajustes.plantillaConfirmacion),
    primerasSinOrigen(organizationId, medianoche(addDaysISO(fecha, -30), zona)),
    anunciosSinResponder(organizationId, ahora),
  ]);
  return { fecha, manana, preagendas: pre, confirmaciones: conf, plantilla, sinOrigen, anunciosSinResponder: anuncios };
}

export class ConfirmacionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

/**
 * Manda la plantilla de confirmación a cada turno de mañana que todavía no la
 * recibió. Variables, en orden: paciente, doctor, día y hora. Un envío que
 * falla no frena a los demás; vuelve en `fallidos`.
 */
export async function enviarConfirmaciones(
  organizationId: string,
  ahora = new Date()
): Promise<{ enviados: number; fallidos: { nombre: string; motivo: string }[] }> {
  const hoy = await leerHoy(organizationId, ahora);
  if (hoy.plantilla.estado !== "lista") {
    throw new ConfirmacionError(409, "plantilla_no_lista", "La plantilla de confirmación todavía no está aprobada por Meta");
  }
  const { templateId, variables } = hoy.plantilla;
  let enviados = 0;
  const fallidos: { nombre: string; motivo: string }[] = [];
  for (const c of hoy.confirmaciones) {
    if (c.enviada) continue;
    if (!c.conversationId) {
      fallidos.push({ nombre: c.nombre, motivo: "No tiene chat de WhatsApp" });
      continue;
    }
    const valores = [c.nombre.split(" ")[0] ?? c.nombre, c.profesional, fechaLarga(hoy.manana).replace(/ de \d{4}$/, ""), c.hora].slice(0, variables);
    try {
      await sendTemplate({ organizationId, conversationId: c.conversationId, templateId, variables: valores });
      await getDb().update(schema.turno).set({ confirmacionEnviadaAt: new Date() }).where(eq(schema.turno.id, c.turnoId));
      enviados++;
    } catch (e) {
      fallidos.push({ nombre: c.nombre, motivo: e instanceof Error ? e.message : "No se pudo enviar" });
    }
  }
  return { enviados, fallidos };
}
