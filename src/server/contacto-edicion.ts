import { and, asc, desc, eq, ne, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { explicarMotivoTelefono, normalizarTelefono } from "@/lib/telefono";
import type { EdicionContacto } from "@/lib/types";
import { SIN_PROFESIONAL } from "@/lib/vocabulario";
import { turnosEnabled } from "@/server/turnos/flag";

/**
 * Editar los datos de una persona desde su ficha (Pacientes, el chat): qué se
 * puede tocar y el cambio de teléfono, que no es un dato más: es a dónde se le
 * escribe y con lo que se la reconoce cuando escribe.
 */

/** ¿Tiene un chat? Entonces su teléfono es el de ese chat y no se cambia a mano. */
async function tieneChat(organizationId: string, contactId: string): Promise<boolean> {
  const [c] = await getDb()
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, organizationId, eq(schema.conversation.contactId, contactId)))
    .limit(1);
  return Boolean(c);
}

/** Lo que el formulario necesita además del contacto. El doctor es el mismo que pinta la Bandeja. */
export async function edicionDelContacto(
  organizationId: string,
  contacto: { id: string; profesionalId: string | null }
): Promise<EdicionContacto> {
  const telefonoEditable = !(await tieneChat(organizationId, contacto.id));
  if (!turnosEnabled()) return { telefonoEditable, doctores: [], doctorId: null };
  const doctores = await getDb()
    .select({ id: schema.turnoProfesional.id, nombre: schema.turnoProfesional.nombre })
    .from(schema.turnoProfesional)
    .where(scoped(schema.turnoProfesional.organizationId, organizationId, eq(schema.turnoProfesional.activo, true)))
    .orderBy(asc(schema.turnoProfesional.orden));
  let doctorId = contacto.profesionalId === SIN_PROFESIONAL ? null : contacto.profesionalId;
  if (!contacto.profesionalId) {
    const [t] = await getDb()
      .select({ id: schema.turno.profesionalId })
      .from(schema.turno)
      .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.contactId, contacto.id)))
      .orderBy(desc(schema.turno.inicio))
      .limit(1);
    doctorId = t?.id ?? null;
  }
  return { telefonoEditable, doctores, doctorId };
}

export type CambioDeTelefono =
  | { ok: true; set: { phone: string | null; waIdentity: string } }
  | { ok: false; status: 404 | 409 | 422; code: string; message: string };

/** Valida un teléfono nuevo (vacío lo saca) y devuelve lo que hay que guardar. */
export async function cambioDeTelefono(organizationId: string, contactId: string, crudo: string | null): Promise<CambioDeTelefono> {
  if (await tieneChat(organizationId, contactId)) {
    return { ok: false, status: 409, code: "telefono_del_chat", message: "El teléfono es el de su chat de WhatsApp: no se puede cambiar" };
  }
  if (!crudo?.trim()) return { ok: true, set: { phone: null, waIdentity: `manual:${contactId}` } };
  const n = normalizarTelefono(crudo);
  if (!n.ok) return { ok: false, status: 422, code: "telefono_invalido", message: explicarMotivoTelefono(n.motivo) };
  const [otro] = await getDb()
    .select({ name: schema.contact.name })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        and(ne(schema.contact.id, contactId), or(eq(schema.contact.phone, n.telefono), eq(schema.contact.waIdentity, n.telefono)))
      )
    )
    .limit(1);
  if (otro) {
    return { ok: false, status: 409, code: "duplicate", message: `Ese teléfono ya es de «${otro.name}». Si es la misma persona, usá «Unir con otra ficha»` };
  }
  return { ok: true, set: { phone: n.telefono, waIdentity: n.telefono } };
}
