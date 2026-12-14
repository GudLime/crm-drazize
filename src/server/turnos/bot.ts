import { randomBytes } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, dayIsoInTz, labelInTz } from "@/lib/time/slots";
import {
  atiendeEseDia,
  daElTipo,
  etiquetaConProfesional,
  horizonte,
  nombreParaTurno,
  profesionalDeFicha,
  tipoAUsar,
  tipoDeFicha,
} from "@/lib/turnos";
import type { AvailableSlot } from "@/server/agenda/availability";
import type { BookingPayload } from "@/server/agenda/http";
import { armarHuecos, daysWithAgenda, type ConsultaDeHuecos, type SpreadSlot } from "@/server/agenda/spread";
import { TurnoError, huecosLibres, leerConfiguracion, tomarTurno, type Configuracion, type Tipo } from "@/server/turnos/servicio";

/**
 * 072 — El cerebro (Nea) consulta y reserva turnos.
 *
 * Con `TURNOS` encendida, `GET /api/bot/availability` y `POST /api/bot/bookings`
 * vienen acá (antes que Reservas y que la agenda). El contrato con el cerebro
 * NO cambia (`docs/openapi.json`): los mismos huecos en UTC, la oferta
 * registrada por conversación, 201 al crear y el mismo sobre de error anidado
 * con `slots` como hermano para volver a ofrecer.
 *
 * Lo que la agenda no pide y un turno sí sale de la ficha que escribe el
 * cerebro (ver `INSTRUCCIONES_TURNOS`): `profesional` y `tipo_consulta`. Cada
 * hueco ofrecido queda guardado con su profesional y su tipo
 * (`turno_ofrecido`): reservar toma exactamente lo que se ofreció.
 */

type SlotOfrecido = { startUtc: string; label: string };

export class ErrorDelBot extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly slots: SlotOfrecido[] = []
  ) {
    super(message);
  }
}

export function respuestaDeError(err: unknown): Response {
  if (!(err instanceof ErrorDelBot)) throw err;
  return Response.json({ error: { code: err.code, message: err.message }, slots: err.slots }, { status: err.status });
}

async function laConversacion(organizationId: string, conversationId: string) {
  const [fila] = await getDb()
    .select({
      contactId: schema.conversation.contactId,
      isTest: schema.conversation.isTest,
      ficha: schema.contact.ficha,
      nombre: schema.contact.name,
    })
    .from(schema.conversation)
    .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
    .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.id, conversationId)))
    .limit(1);
  if (!fila) throw new ErrorDelBot(404, "not_found", "Conversación no encontrada");
  return fila;
}

// ─── La oferta, con profesional y tipo ──────────────────────────────────

type Oferta = { inicio: string; profesionalId: string; tipoId: string; etiqueta: string };

async function reemplazarOferta(organizationId: string, conversationId: string, ofertas: Oferta[]): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx
      .delete(schema.turnoOfrecido)
      .where(scoped(schema.turnoOfrecido.organizationId, organizationId, eq(schema.turnoOfrecido.conversationId, conversationId)));
    if (!ofertas.length) return;
    await tx.insert(schema.turnoOfrecido).values(
      ofertas.map((o) => ({
        id: newId("turnoOfrecido"),
        organizationId,
        conversationId,
        inicio: new Date(o.inicio),
        profesionalId: o.profesionalId,
        tipoId: o.tipoId,
        etiqueta: o.etiqueta,
      }))
    );
  });
}

async function leerOferta(organizationId: string, conversationId: string): Promise<Oferta[]> {
  const filas = await getDb()
    .select()
    .from(schema.turnoOfrecido)
    .where(scoped(schema.turnoOfrecido.organizationId, organizationId, eq(schema.turnoOfrecido.conversationId, conversationId)))
    .orderBy(asc(schema.turnoOfrecido.inicio));
  return filas.map((f) => ({ inicio: f.inicio.toISOString(), profesionalId: f.profesionalId, tipoId: f.tipoId, etiqueta: f.etiqueta }));
}

const aSlotsOfrecidos = (ofertas: Oferta[]): SlotOfrecido[] => ofertas.map((o) => ({ startUtc: o.inicio, label: o.etiqueta }));

// ─── Qué pide la ficha ──────────────────────────────────────────────────

type Pedido = { profesionalIds: string[]; tipo: Tipo; varios: boolean };

/** A qué profesionales y con qué tipo se busca, según la ficha. Lo que no cierra: `derivar`. */
function pedidoDe(config: Configuracion, ficha: Record<string, unknown> | null): Pedido {
  const activos = config.profesionales.filter((p) => p.activo);
  const tipo = tipoAUsar(config.tipos, tipoDeFicha(ficha, config.tipos));
  if (!activos.length || !tipo) {
    throw new ErrorDelBot(409, "derivar", "El consultorio todavía no tiene profesionales o tipos de consulta cargados: el turno lo da alguien del equipo");
  }
  const pedido = profesionalDeFicha(ficha, config.profesionales);
  let ids: string[];
  if (pedido.estado === "uno") ids = [pedido.id];
  else if (pedido.estado === "varios") ids = pedido.ids;
  else if (pedido.estado === "desconocido") {
    throw new ErrorDelBot(
      409,
      "derivar",
      `«${pedido.texto}» no es un profesional del consultorio. Los que atienden: ${activos.map((p) => p.nombre).join(", ")}`
    );
  } else ids = activos.map((p) => p.id);
  const queLoDan = ids.filter((id) => daElTipo(tipo, id));
  if (!queLoDan.length) {
    const nombres = ids.map((id) => config.profesionales.find((p) => p.id === id)?.nombre).filter(Boolean).join(", ");
    throw new ErrorDelBot(409, "derivar", `${nombres} no da ${tipo.nombre}: el turno lo ve alguien del equipo`);
  }
  return { profesionalIds: queLoDan, tipo, varios: queLoDan.length > 1 };
}

/** Cuántos de los profesionales pedidos atienden ese día: para distinguir «cerrado» de «lleno». */
function atiendenEseDia(config: Configuracion, pedido: Pedido, fecha: string): number {
  return config.profesionales.filter((p) => pedido.profesionalIds.includes(p.id) && atiendeEseDia(p.horario, fecha, config.ajustes.zonaHoraria)).length;
}

// ─── Consultar ──────────────────────────────────────────────────────────

async function huecos(
  organizationId: string,
  config: Configuracion,
  pedido: Pedido,
  q: { date: string | null; limit: number; perDay: number; days: number; now: Date }
): Promise<{ slots: SpreadSlot[]; query: ConsultaDeHuecos; profesionalDe: Map<number, string> }> {
  const zona = config.ajustes.zonaHoraria;
  const { hoy, hasta } = horizonte(q.now, zona, config.ajustes.anticipacionDias, config.ajustes.hastaMesSiguiente);
  const desdeFecha = q.date ?? hoy;
  const hastaFecha = q.date ?? addDaysISO(hoy, Math.max(0, q.days - 1));
  const dentro = !q.date || (q.date >= hoy && q.date <= hasta);
  let libres = dentro
    ? await huecosLibres(organizationId, { config, profesionalIds: pedido.profesionalIds, tipo: pedido.tipo, desdeFecha, hastaFecha, ahora: q.now })
    : [];
  // Sin fecha pedida y nada en los próximos días (agenda completa o
  // bloqueada): el reparto arranca en el primer día con lugar, dentro del
  // horizonte, en vez de volver vacío y que el agente lo dé por lleno.
  let dias = q.days;
  if (!q.date && libres.length === 0 && hastaFecha < hasta) {
    const masAdelante = await huecosLibres(organizationId, {
      config,
      profesionalIds: pedido.profesionalIds,
      tipo: pedido.tipo,
      desdeFecha: addDaysISO(hastaFecha, 1),
      hastaFecha: hasta,
      ahora: q.now,
    });
    const primero = masAdelante.map((l) => dayIsoInTz(new Date(l.inicio), zona)).sort()[0];
    if (primero) {
      const finDeVentana = addDaysISO(primero, Math.max(0, q.days - 1));
      libres = masAdelante.filter((l) => dayIsoInTz(new Date(l.inicio), zona) <= finDeVentana);
      dias = Math.round((Date.parse(`${finDeVentana}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 86_400_000) + 1;
    }
  }
  const nombre = new Map(config.profesionales.map((p) => [p.id, p.nombre]));
  const profesionalDe = new Map<number, string>();
  const todos: AvailableSlot[] = libres.map((l) => {
    profesionalDe.set(Date.parse(l.inicio), l.profesionalId);
    return {
      startUtc: l.inicio,
      endUtc: new Date(Date.parse(l.inicio) + l.duracionMinutos * 60_000).toISOString(),
      // Siempre con quién: el paciente tiene que saber con qué profesional es (regla 4).
      label: etiquetaConProfesional(labelInTz(l.inicio, zona), nombre.get(l.profesionalId) ?? null),
    };
  });
  const { slots, query } = armarHuecos({
    todos,
    timezone: zona,
    now: q.now,
    maxDaysAhead: config.ajustes.anticipacionDias,
    limit: q.limit,
    perDay: q.perDay,
    days: dias,
    date: q.date,
    candidatosDelDia: q.date ? atiendenEseDia(config, pedido, q.date) : undefined,
  });
  return { slots, query, profesionalDe };
}

const formaDelContrato = (s: SpreadSlot) => ({
  startUtc: s.startUtc,
  endUtc: s.endUtc,
  label: s.label,
  dayIso: s.dayIso,
  dayLabel: s.dayLabel,
  time: s.time,
});

function ofertasDe(slots: SpreadSlot[], profesionalDe: Map<number, string>, tipo: Tipo): Oferta[] {
  return slots.flatMap((s) => {
    const profesionalId = profesionalDe.get(Date.parse(s.startUtc));
    return profesionalId ? [{ inicio: s.startUtc, profesionalId, tipoId: tipo.id, etiqueta: s.label }] : [];
  });
}

export async function huecosParaElBot(
  organizationId: string,
  input: { conversationId: string; date: string | null; limit: number; perDay: number; days: number; now?: Date }
) {
  const conv = await laConversacion(organizationId, input.conversationId);
  const config = await leerConfiguracion(organizationId);
  const pedido = pedidoDe(config, conv.ficha);
  const now = input.now ?? new Date();
  const { slots, query, profesionalDe } = await huecos(organizationId, config, pedido, { ...input, now });
  // Igual que la agenda: la oferta vigente es la última, pero una consulta por
  // día que no encontró nada no borra lo que ya se había ofrecido.
  if (!input.date || slots.length > 0) {
    await reemplazarOferta(organizationId, input.conversationId, ofertasDe(slots, profesionalDe, pedido.tipo));
  }
  return { slots: slots.map(formaDelContrato), diasConAgenda: daysWithAgenda(slots), query };
}

// ─── Reservar ───────────────────────────────────────────────────────────

/**
 * Ese horario ya no está libre: alternativas frescas del mismo día (o, si no
 * queda ninguna, el reparto de los próximos), registradas como la nueva oferta.
 */
async function sinLugar(
  organizationId: string,
  conversationId: string,
  config: Configuracion,
  pedido: Pedido,
  fecha: string,
  now: Date
): Promise<ErrorDelBot> {
  const base = { limit: 12, perDay: 3, days: 5, now };
  let r = await huecos(organizationId, config, pedido, { ...base, date: fecha });
  if (!r.slots.length) r = await huecos(organizationId, config, pedido, { ...base, date: null });
  await reemplazarOferta(organizationId, conversationId, ofertasDe(r.slots, r.profesionalDe, pedido.tipo));
  return new ErrorDelBot(409, "slot_taken", "Ese horario ya no está libre", r.slots.map(formaDelContrato));
}

export async function reservarDesdeElBot(
  organizationId: string,
  input: { conversationId: string; startUtc: string; notes: string | null; now?: Date }
): Promise<BookingPayload> {
  const now = input.now ?? new Date();
  const conv = await laConversacion(organizationId, input.conversationId);
  const pedidoMs = Date.parse(input.startUtc);
  if (Number.isNaN(pedidoMs)) throw new ErrorDelBot(422, "invalid_body", "Instante inválido");

  // La regla innegociable: solo se reserva lo que se ofreció, con quien se ofreció.
  const ofertas = await leerOferta(organizationId, input.conversationId);
  const oferta = ofertas.find((o) => Date.parse(o.inicio) === pedidoMs);
  if (!oferta) {
    throw new ErrorDelBot(409, "slot_not_offered", "Ese horario no se ofreció en esta conversación", aSlotsOfrecidos(ofertas));
  }

  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const tipo = config.tipos.find((t) => t.id === oferta.tipoId);
  const profesional = config.profesionales.find((p) => p.id === oferta.profesionalId);
  if (!tipo || !profesional) {
    throw new ErrorDelBot(409, "slot_not_offered", "Lo ofrecido ya no existe en el consultorio: volvé a consultar", []);
  }
  const fecha = dayIsoInTz(new Date(pedidoMs), zona);
  const pedido: Pedido = { profesionalIds: [profesional.id], tipo, varios: false };
  // Para re-ofrecer se respeta lo que pide la ficha (si dejó de cerrar, solo este profesional).
  const pedidoParaReofrecer = (() => {
    try {
      return pedidoDe(config, conv.ficha);
    } catch {
      return pedido;
    }
  })();

  // Laboratorio: una conversación de prueba nunca ocupa horario. Se contesta
  // como si reservara, con las mismas reglas, sin crear nada.
  if (conv.isTest) {
    const libres = await huecosLibres(organizationId, {
      config,
      profesionalIds: [profesional.id],
      tipo,
      desdeFecha: fecha,
      hastaFecha: fecha,
      ahora: now,
    });
    if (!libres.some((l) => Date.parse(l.inicio) === pedidoMs)) {
      throw await sinLugar(organizationId, input.conversationId, config, pedidoParaReofrecer, fecha, now);
    }
    await reemplazarOferta(organizationId, input.conversationId, []);
    return { bookingId: `prueba_${randomBytes(9).toString("base64url")}`, meetingLink: null, linkPending: false, label: oferta.etiqueta };
  }

  try {
    const turno = await tomarTurno(organizationId, {
      contactId: conv.contactId,
      conversationId: input.conversationId,
      profesionalId: profesional.id,
      tipoId: tipo.id,
      inicio: new Date(pedidoMs).toISOString(),
      nombre: nombreParaTurno(conv.ficha, conv.nombre),
      canal: "whatsapp",
      notas: input.notes?.trim() || null,
      actor: { fuente: "ia" },
      // v11 — Con el ajuste prendido, lo que reserva el agente espera la confirmación del equipo.
      estado: config.ajustes.agenteEnPreagenda ? "visito" : "reservo",
      ahora: now,
    });
    await reemplazarOferta(organizationId, input.conversationId, []);
    return { bookingId: turno.id, meetingLink: null, linkPending: false, label: oferta.etiqueta };
  } catch (err) {
    if (!(err instanceof TurnoError)) throw err;
    if (err.code === "sin_lugar") {
      throw await sinLugar(organizationId, input.conversationId, config, pedidoParaReofrecer, fecha, now);
    }
    if (err.code === "profesional_inactivo" || err.code === "tipo_no_lo_da") throw new ErrorDelBot(409, "derivar", err.message);
    throw new ErrorDelBot(err.status, err.code, err.message);
  }
}
