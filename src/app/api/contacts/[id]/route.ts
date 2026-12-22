import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { VALORES_TIPO_CONTACTO, type TipoContacto } from "@/lib/ventas";
import { cambiarTiposContacto } from "@/server/oportunidades";
import { SIN_PROFESIONAL } from "@/lib/vocabulario";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import {
  getContactById,
  getContactStage,
  serializeContact,
} from "@/server/contacts";
import { upsertFicha } from "@/server/bot/ficha";
import { publish } from "@/server/events/bus";
import { pauseConversations } from "@/server/contacts-import";
import { cuentaComoAnuncio } from "@/lib/anuncios";
import {
  anuncioDelContacto,
  repararImagenSiFalta,
} from "@/server/attribution/store";
import { cambioDeTelefono, edicionDelContacto } from "@/server/contacto-edicion";
import { alcanceDe, noEncontrado, puedeVerContacto } from "@/server/acceso";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (!(await puedeVerContacto(alcanceDe(session), id))) return noEncontrado("Ese contacto");
  const contact = await getContactById(session.organizationId, id);
  if (!contact) return apiError(404, "not_found", "Contacto no encontrado");
  const [stageRow, anuncio, edicion] = await Promise.all([
    getContactStage(session.organizationId, id),
    anuncioDelContacto(session.organizationId, id),
    edicionDelContacto(session.organizationId, contact),
  ]);
  // 018 — Sin imagen todavía: se reintenta en segundo plano y llega por SSE.
  if (anuncio && !anuncio.imageAssetId) {
    repararImagenSiFalta(session.organizationId, id);
  }
  return Response.json({
    contact: serializeContact(contact, null, null, cuentaComoAnuncio(anuncio)),
    // 018 — de qué anuncio llegó, o null si escribió por su cuenta.
    anuncio,
    edicion,
    stage: stageRow
      ? {
          id: stageRow.stage.id,
          name: stageRow.stage.name,
          position: stageRow.stage.position,
          kind: stageRow.stage.kind,
        }
      : null,
    lead: stageRow ? { id: stageRow.lead.id } : null,
  });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(4000).nullable().optional(),
  /** Como lo escriban; `null` lo saca. Solo si la persona no tiene chat (es a dónde se le escribe). */
  phone: z.string().trim().max(40).nullable().optional(),
  /** 068 — Tipo de contacto (lo decide una persona); `null` = sin clasificar. */
  /** v4 — Lo que la persona es (selección múltiple). Reemplaza la lista. */
  tiposContacto: z.array(z.enum(VALORES_TIPO_CONTACTO as [TipoContacto, ...TipoContacto[]])).max(10).optional(),
  /** War: correo opcional; `null` lo borra. */
  email: z.string().trim().max(254).email("Correo no válido").nullable().optional(),
  /** 027 — El agente no le responde a esta persona; se lleva a su conversación. */
  aiPaused: z.boolean().optional(),
  archived: z.boolean().optional(),
  /**
   * Parche de la ficha: solo las claves que cambian. `null` borra una clave.
   * No es un reemplazo — el agente sigue escribiendo mientras el dueño
   * corrige, y mandar la ficha entera haría que el último en guardar le
   * borrara lo recién descubierto al otro.
   */
  ficha: z.record(z.string(), z.unknown()).optional(),
  /** Turnos — con qué doctor se atiende (lo elige la recepción en la Bandeja); `null` = el de su último turno; `ninguno` = sin doctor. */
  profesionalId: z.string().min(1).max(40).nullable().optional(),
});

export const PATCH = withAuth(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (!(await puedeVerContacto(alcanceDe(session), id))) return noEncontrado("Ese contacto");
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;

  // Primero lo que puede rebotar, así un error no deja la mitad guardada.
  let telefono: { phone: string | null; waIdentity: string } | null = null;
  if (body.data.phone !== undefined) {
    const cambio = await cambioDeTelefono(session.organizationId, id, body.data.phone);
    if (!cambio.ok) return apiError(cambio.status, cambio.code, cambio.message);
    telefono = cambio.set;
  }

  // La ficha va por su propia puerta —la MISMA que usa el cerebro externo en
  // `PUT /api/bot/ficha`— para heredar el merge y las cotas. Escribirla aquí
  // con un `set` plano sería un segundo camino con otras reglas.
  if (body.data.ficha !== undefined) {
    const res = await upsertFicha({
      organizationId: session.organizationId,
      contactId: id,
      ficha: body.data.ficha,
    });
    if (!res) return apiError(404, "not_found", "Contacto no encontrado");
  }

  const set: Record<string, unknown> = { updatedAt: new Date(), ...telefono };
  if (body.data.name !== undefined) {
    set.name = body.data.name;
    // Lo escribio una persona: a partir de aqui WhatsApp ya no lo pisa (#51).
    set.nameSource = "manual";
  }
  if (body.data.notes !== undefined) set.notes = body.data.notes;
  if (body.data.email !== undefined) {
    set.email = body.data.email?.toLowerCase() ?? null;
  }
  if (body.data.archived !== undefined) {
    set.archivedAt = body.data.archived ? new Date() : null;
  }
  if (body.data.aiPaused !== undefined) set.aiPaused = body.data.aiPaused;
  if (body.data.profesionalId !== undefined) {
    if (body.data.profesionalId && body.data.profesionalId !== SIN_PROFESIONAL) {
      const [p] = await getDb()
        .select({ id: schema.turnoProfesional.id })
        .from(schema.turnoProfesional)
        .where(scoped(schema.turnoProfesional.organizationId, session.organizationId, eq(schema.turnoProfesional.id, body.data.profesionalId)))
        .limit(1);
      if (!p) return apiError(422, "profesional_inexistente", "Ese profesional no existe");
    }
    set.profesionalId = body.data.profesionalId;
  }

  const db = getDb();
  const anterior = body.data.name !== undefined ? await getContactById(session.organizationId, id) : null;
  const updated = await db
    .update(schema.contact)
    .set(set)
    .where(
      scoped(
        schema.contact.organizationId,
        session.organizationId,
        eq(schema.contact.id, id)
      )
    )
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Contacto no encontrado");
  // Sus turnos llevan el nombre escrito: los que decían el anterior pasan al
  // nuevo. Uno a nombre de otra persona (un familiar) queda como está.
  if (anterior && anterior.name !== updated[0].name) {
    await db
      .update(schema.turno)
      .set({ nombre: updated[0].name })
      .where(scoped(schema.turno.organizationId, session.organizationId, and(eq(schema.turno.contactId, id), eq(schema.turno.nombre, anterior.name))));
  }
  // El nombre nuevo se ve enseguida en la Bandeja y en el encabezado del chat.
  if (body.data.name !== undefined || body.data.profesionalId !== undefined) {
    const convs = await getDb()
      .select({ id: schema.conversation.id })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, session.organizationId, eq(schema.conversation.contactId, id)));
    for (const c of convs) publish(session.organizationId, { type: "conversation.updated", data: { conversation: { id: c.id } } });
  }
  // v4 — Lo que la persona es: va por su puerta.
  if (body.data.tiposContacto !== undefined) {
    await cambiarTiposContacto({
      organizationId: session.organizationId,
      contactId: id,
      tipos: body.data.tiposContacto,
      fuente: "persona",
      userId: session.userId,
    });
    const [fresco] = await getDb()
      .select()
      .from(schema.contact)
      .where(eq(schema.contact.id, id))
      .limit(1);
    if (fresco) updated[0] = fresco;
  }
  // 027: la pausa se lleva a la conversación que ya exista; sin esto no
  // tendría efecto hasta que naciera otra.
  if (body.data.aiPaused !== undefined) {
    await pauseConversations(session.organizationId, [id], body.data.aiPaused);
  }
  const anuncio = await anuncioDelContacto(session.organizationId, id);
  return Response.json({
    contact: serializeContact(updated[0], null, null, cuentaComoAnuncio(anuncio)),
  });
});
