import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { parseBody, withAdmin } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { despachoActivo } from "@/server/brains/config";
import { despacharAlCerebro } from "@/server/dispatch/encolar";

export const dynamic = "force-dynamic";

const cuerpo = z.object({
  /** Desde cuándo (ISO): los chats cuyo último entrante es de ahí en adelante. */
  desde: z.string().datetime({ offset: true }),
  /** Un chat puntual: se le pasa a la IA aunque lo último lo haya escrito ella. */
  conversationId: z.string().min(1).max(40).optional(),
  /** Solo contar, sin despachar. */
  ensayo: z.boolean().default(false),
});

/**
 * Le pasa a la IA los chats que quedaron sin respuesta (por ejemplo, mientras
 * el cerebro no podía contestar): el último mensaje es del paciente, la IA
 * está activa en ese chat y nadie lo tomó. Cada uno sigue el camino de
 * siempre (`despacharAlCerebro`), con sus mismas reglas.
 */
export const POST = withAdmin(async (session, req: Request) => {
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const db = getDb();
  if (body.data.conversationId) {
    const [ultimoEntrante] = await db
      .select({ id: schema.message.id })
      .from(schema.message)
      .where(
        and(
          eq(schema.message.conversationId, body.data.conversationId),
          eq(schema.message.organizationId, session.organizationId),
          eq(schema.message.direction, "in")
        )
      )
      .orderBy(desc(schema.message.createdAt))
      .limit(1);
    if (ultimoEntrante && !body.data.ensayo && despachoActivo()) {
      await despacharAlCerebro(body.data.conversationId, session.organizationId, ultimoEntrante.id);
    }
    return Response.json({ chats: ultimoEntrante ? 1 : 0, ensayo: body.data.ensayo });
  }
  const convs = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        session.organizationId,
        eq(schema.conversation.aiEnabled, true),
        isNull(schema.conversation.handoffAt),
        eq(schema.conversation.isTest, false),
        gte(schema.conversation.lastInboundAt, new Date(body.data.desde)),
        sql`${schema.conversation.lastInboundAt} >= coalesce(${schema.conversation.lastMessageAt}, ${schema.conversation.lastInboundAt})`
      )
    );
  const despachados: string[] = [];
  for (const c of convs) {
    const [ultimo] = await db
      .select({ id: schema.message.id, direction: schema.message.direction })
      .from(schema.message)
      .where(and(eq(schema.message.conversationId, c.id), eq(schema.message.organizationId, session.organizationId)))
      .orderBy(desc(schema.message.createdAt))
      .limit(1);
    if (!ultimo || ultimo.direction !== "in") continue;
    if (!body.data.ensayo && despachoActivo()) await despacharAlCerebro(c.id, session.organizationId, ultimo.id);
    despachados.push(c.id);
  }
  return Response.json({ chats: despachados.length, ensayo: body.data.ensayo });
});
