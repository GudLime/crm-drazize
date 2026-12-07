import { asc, desc, eq, gt, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { textoAmbientes, type DatosPlantilla } from "@/lib/plantilla-mapeo";
import { businessTimezone } from "@/server/analytics/period";

/**
 * v9 — Los datos del CRM que pueden ir en una plantilla de WhatsApp, para un
 * contacto: los de su oportunidad abierta (o la última), su próxima visita y
 * su vendedor. Lo que falta queda en null y se completa a mano.
 */
export async function datosParaPlantilla(organizationId: string, contactId: string): Promise<DatosPlantilla> {
  const db = getDb();
  const op = schema.oportunidad;
  const [contacto] = await db
    .select({ name: schema.contact.name })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!contacto) return {};

  const [o] = await db
    .select({
      id: op.id,
      edificioId: op.edificioId,
      vendedor: schema.user.name,
      unidad: sql<string | null>`(select d.unidad from ${schema.departamento} d where d.id = ${op.departamentoId})`,
    })
    .from(op)
    .leftJoin(schema.user, eq(schema.user.id, op.responsableUserId))
    .where(scoped(op.organizationId, organizationId, eq(op.contactId, contactId)))
    .orderBy(sql`(${op.cerradaAt} is null) desc`, desc(op.updatedAt))
    .limit(1);

  const [edificios, ambientes, visita, tz] = await Promise.all([
    o
      ? db
          .select({ nombre: schema.edificio.nombre })
          .from(schema.oportunidadEdificio)
          .innerJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidadEdificio.edificioId))
          .where(
            scoped(schema.oportunidadEdificio.organizationId, organizationId, eq(schema.oportunidadEdificio.oportunidadId, o.id))
          )
      : Promise.resolve([]),
    o
      ? db
          .select({ n: schema.oportunidadAmbiente.ambientes })
          .from(schema.oportunidadAmbiente)
          .where(
            scoped(schema.oportunidadAmbiente.organizationId, organizationId, eq(schema.oportunidadAmbiente.oportunidadId, o.id))
          )
      : Promise.resolve([]),
    db
      .select({ at: schema.booking.scheduledAt })
      .from(schema.booking)
      .where(
        scoped(
          schema.booking.organizationId,
          organizationId,
          eq(schema.booking.contactId, contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.isTest, false),
          ne(schema.booking.status, "cancelada"),
          gt(schema.booking.scheduledAt, new Date())
        )
      )
      .orderBy(asc(schema.booking.scheduledAt))
      .limit(1),
    businessTimezone(organizationId),
  ]);

  // Sin edificios de interés: el edificio de la oportunidad (dato viejo).
  let edificio: string | null = edificios.length > 0 ? edificios.map((e) => e.nombre).join(" y ") : null;
  if (!edificio && o?.edificioId) {
    const [e] = await db
      .select({ nombre: schema.edificio.nombre })
      .from(schema.edificio)
      .where(scoped(schema.edificio.organizationId, organizationId, eq(schema.edificio.id, o.edificioId)))
      .limit(1);
    edificio = e?.nombre ?? null;
  }

  const proxima = visita[0]?.at;
  const fmtDia = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: tz });
  const fmtHora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz });
  const primero = (s: string | null | undefined) => s?.trim().split(/\s+/)[0] ?? null;
  return {
    nombre: primero(contacto.name),
    edificio,
    ambientes: textoAmbientes(ambientes.map((a) => a.n)),
    vendedor: primero(o?.vendedor),
    fecha_visita: proxima ? `${fmtDia.format(proxima)} a las ${fmtHora.format(proxima)}` : null,
    dia_visita: proxima ? fmtDia.format(proxima) : null,
    hora_visita: proxima ? fmtHora.format(proxima) : null,
    unidad: o?.unidad ?? null,
  };
}

