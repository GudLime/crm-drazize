import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { publish } from "@/server/events/bus";

export const dynamic = "force-dynamic";

const cuerpo = z.object({ otroId: z.string().min(1).max(40) });

/** Un nombre que en realidad es el teléfono (la ficha nació de un número suelto). */
const esTelefono = (n: string | null) => !n || /^[\d\s+()-]{6,}$/.test(n.trim());

/**
 * Unir fichas repetidas: todo lo de `otroId` (turnos, consultas, registros de
 * la web con su origen y Click ID, chat, notas…) pasa a esta ficha y la otra
 * se borra. Si las dos tienen chat no se unen: serían dos conversaciones de
 * WhatsApp distintas.
 */
export const POST = withAuth(async (session, req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const { otroId } = body.data;
  if (otroId === id) return apiError(422, "misma_ficha", "Es la misma ficha");
  const db = getDb();
  const org = session.organizationId;
  const fichas = await db
    .select()
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, org, sql`${schema.contact.id} in (${id}, ${otroId})`));
  const queda = fichas.find((f) => f.id === id);
  const sale = fichas.find((f) => f.id === otroId);
  if (!queda || !sale) return apiError(404, "not_found", "Contacto no encontrado");
  const chats = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, org, sql`${schema.conversation.contactId} in (${id}, ${otroId})`));
  const conChat = new Set(chats.map((c) => c.contactId));
  if (conChat.has(id) && conChat.has(otroId)) {
    return apiError(409, "dos_chats", "Las dos fichas tienen chat de WhatsApp: no se pueden unir");
  }

  // Todas las tablas con contact_id (y organización), sin enumerarlas a mano:
  // así una tabla nueva no queda huérfana al unir.
  const tablas = (await db.execute(sql`
    select c.table_name as tabla
    from information_schema.columns c
    join information_schema.columns o on o.table_name = c.table_name and o.table_schema = c.table_schema and o.column_name = 'organization_id'
    where c.table_schema = 'public' and c.column_name = 'contact_id' and c.table_name <> 'contact'
  `)) as unknown as Array<{ tabla: string }>;
  // Tablas de una fila por contacto: si las dos fichas tienen la suya, queda
  // la de esta ficha y la otra se descarta antes de mover.
  const unaPorContacto = ["lead", "reserva_comensal"];
  const movidas: Record<string, number> = {};
  try {
    await db.transaction(async (tx) => {
      for (const tabla of unaPorContacto) {
        if (!tablas.some((t) => t.tabla === tabla)) continue;
        await tx.execute(sql`
          delete from ${sql.identifier(tabla)} where contact_id = ${otroId} and organization_id = ${org}
          and exists (select 1 from ${sql.identifier(tabla)} x where x.contact_id = ${id} and x.organization_id = ${org})`);
      }
      for (const { tabla } of tablas) {
        const r = (await tx.execute(
          sql`update ${sql.identifier(tabla)} set contact_id = ${id} where contact_id = ${otroId} and organization_id = ${org}`
        )) as unknown as { count?: number };
        if (r.count) movidas[tabla] = r.count;
      }
      // Lo de la ficha que se va que esta no tenía.
      await tx
        .update(schema.contact)
        .set({
          name: esTelefono(queda.name) && !esTelefono(sale.name) ? sale.name : queda.name,
          phone: queda.phone ?? sale.phone,
          email: queda.email ?? sale.email,
          notes: [queda.notes, sale.notes].filter(Boolean).join("\n") || null,
          updatedAt: new Date(),
        })
        .where(and(eq(schema.contact.id, id), eq(schema.contact.organizationId, org)));
      await tx.delete(schema.contact).where(and(eq(schema.contact.id, otroId), eq(schema.contact.organizationId, org)));
    });
  } catch (e) {
    // Nada se movió: la transacción vuelve todo atrás.
    console.error("[unir] no se pudo", e instanceof Error ? e.message : e);
    return apiError(409, "no_se_pudo_unir", "No se pudieron unir las fichas; no se cambió nada");
  }
  const convs = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, org, eq(schema.conversation.contactId, id)));
  for (const c of convs) publish(org, { type: "conversation.updated", data: { conversation: { id: c.id } } });
  return Response.json({ ok: true, movidas });
});
