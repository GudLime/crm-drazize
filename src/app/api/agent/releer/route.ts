import { sql } from "drizzle-orm";
import { z } from "zod";
import { parseBody, withAdmin } from "@/lib/api";
import { getDb } from "@/lib/db";
import { leerConsultorio, type LecturaConsultorio } from "@/server/lector-consultorio";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

const cuerpo = z.object({
  /** Los chats con mensajes desde acá (ISO). */
  desde: z.string().datetime({ offset: true }),
  /** Solo decir qué haría, sin tocar nada. */
  ensayo: z.boolean().default(true),
  limite: z.number().int().min(1).max(300).default(100),
  /** Saltear los primeros N (para repasar por partes). */
  desdeElNumero: z.number().int().min(0).default(0),
});

/** Cuántos chats se leen a la vez. */
const A_LA_VEZ = 5;

/**
 * Repasa los chats cuya consulta quedó en Recibido, Conoce información o
 * Preagenda y la pone al día con el lector del consultorio (el mismo que
 * corre solo con cada mensaje). Con `ensayo` lista lo que cambiaría.
 */
export const POST = withAdmin(async (session, req: Request) => {
  if (!turnosEnabled()) return new Response(null, { status: 404 });
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const { desde, ensayo, limite, desdeElNumero } = body.data;
  const filas = (await getDb().execute(sql`
    select c.id, c.contact_id as "contactId", ct.name as nombre
    from conversation c
    join contact ct on ct.id = c.contact_id
    where c.organization_id = ${session.organizationId}
      and c.is_test = false
      and c.last_message_at >= ${new Date(desde).toISOString()}::timestamp
      and exists (
        select 1 from oportunidad o
        where o.contact_id = c.contact_id and o.organization_id = c.organization_id
          and o.estado in ('recibido', 'en_charlas', 'conoce_informacion', 'visito')
      )
      and exists (select 1 from message m where m.conversation_id = c.id and m.direction = 'out')
    order by c.last_message_at desc
    limit ${limite} offset ${desdeElNumero}
  `)) as unknown as Array<{ id: string; contactId: string; nombre: string }>;
  const resultados: Array<{ conversationId: string; nombre: string } & Partial<LecturaConsultorio> & { error?: string }> = [];
  for (let i = 0; i < filas.length; i += A_LA_VEZ) {
    await Promise.all(
      filas.slice(i, i + A_LA_VEZ).map(async (f) => {
        try {
          const r = await leerConsultorio(session.organizationId, f.id, f.contactId, { ensayo });
          if (r && r.etapa) resultados.push({ conversationId: f.id, nombre: f.nombre, ...r });
        } catch (err) {
          resultados.push({ conversationId: f.id, nombre: f.nombre, error: err instanceof Error ? err.message : String(err) });
        }
      })
    );
  }
  return Response.json({ revisados: filas.length, cambios: resultados });
});
