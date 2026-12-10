import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { publish } from "@/server/events/bus";
import { vocabulario } from "@/server/vocabulario";

/**
 * v11 — Una persona del equipo contestó desde el CRM: si el cliente lo pide
 * (`chat.pausarIaAlResponder`), la IA se apaga en ese chat para no hablar
 * encima de ella. Se vuelve a prender desde el chat. No marca derivación: no
 * la pasó la IA. Best-effort: nunca frena el envío.
 */
export async function pausarIaSiRespondePersona(organizationId: string, conversationId: string): Promise<void> {
  try {
    if (!(await vocabulario()).pausarIaAlResponder) return;
    const cambiadas = await getDb()
      .update(schema.conversation)
      .set({ aiEnabled: false, updatedAt: new Date() })
      .where(
        and(
          eq(schema.conversation.organizationId, organizationId),
          eq(schema.conversation.id, conversationId),
          eq(schema.conversation.aiEnabled, true)
        )
      )
      .returning({ id: schema.conversation.id });
    if (cambiadas.length) {
      publish(organizationId, { type: "conversation.updated", data: { conversation: { id: conversationId } } });
    }
  } catch (err) {
    console.warn("[bandeja] no se pausó la IA tras la respuesta del equipo:", err instanceof Error ? err.message : err);
  }
}
