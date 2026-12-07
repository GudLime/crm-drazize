import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, dayIsoInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { fechaLarga } from "@/lib/reservas-agente";
import { countVariables } from "@/lib/templates";
import { sendTemplate } from "@/server/whatsapp/templates";
import { leerAjustes } from "./servicio";

/**
 * v11 — La pantalla Hoy: lo que la recepción tiene que mover en el día. Las
 * preagendas que dio la IA para confirmar, los chats que esperan respuesta y
 * las confirmaciones de los turnos de mañana (por plantilla, cuando Meta la
 * apruebe). Los turnos de hoy los trae la agenda.
 */

const MINUTOS_ESPERA_IA = 3;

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

export type ChatSinResponder = {
  conversationId: string;
  contactId: string;
  nombre: string | null;
  ultimoMensaje: string | null;
  esperaDesde: string;
  derivada: boolean;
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
  sinResponder: ChatSinResponder[];
  confirmaciones: ConfirmacionManiana[];
  plantilla: EstadoPlantilla;
};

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

/**
 * Los chats cuyo último mensaje es del paciente y que nadie va a contestar
 * solo: derivados, con la IA apagada, o que esperan más de unos minutos.
 */
async function sinResponder(organizationId: string): Promise<ChatSinResponder[]> {
  const c = schema.conversation;
  const espera = new Date(Date.now() - MINUTOS_ESPERA_IA * 60_000);
  const filas = await getDb()
    .select({
      id: c.id,
      contactId: c.contactId,
      nombre: schema.contact.name,
      lastInboundAt: c.lastInboundAt,
      handoffAt: c.handoffAt,
      ultimoMensaje: sql<string | null>`(
        select m.text from ${schema.message} m
        where m.conversation_id = ${c.id} and m.direction = 'in'
        order by m.created_at desc limit 1
      )`,
    })
    .from(c)
    .innerJoin(schema.contact, eq(schema.contact.id, c.contactId))
    .where(
      scoped(
        c.organizationId,
        organizationId,
        and(
          eq(c.isTest, false),
          isNull(schema.contact.archivedAt),
          isNotNull(c.lastInboundAt),
          sql`${c.lastInboundAt} >= coalesce(${c.lastMessageAt}, ${c.lastInboundAt})`,
          or(isNotNull(c.handoffAt), eq(c.aiEnabled, false), lt(c.lastInboundAt, espera))
        )
      )
    )
    .orderBy(asc(c.lastInboundAt))
    .limit(30);
  return filas.map((f) => ({
    conversationId: f.id,
    contactId: f.contactId,
    nombre: f.nombre,
    ultimoMensaje: f.ultimoMensaje,
    esperaDesde: (f.lastInboundAt ?? new Date()).toISOString(),
    derivada: Boolean(f.handoffAt),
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
  const [pre, chats, conf, plantilla] = await Promise.all([
    preagendas(organizationId, medianoche(fecha, zona)),
    sinResponder(organizationId),
    turnosDeManiana(organizationId, manana, zona),
    estadoPlantilla(organizationId, ajustes.plantillaConfirmacion),
  ]);
  return { fecha, manana, preagendas: pre, sinResponder: chats, confirmaciones: conf, plantilla };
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
