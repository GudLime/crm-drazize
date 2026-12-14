import { and, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { vocabulario } from "@/server/vocabulario";

/** Los motivos en los que derivó la IA (no una persona ni un error). */
const DERIVA_LA_IA = new Set(["modelo", "cliente", "hostilidad"]);

/**
 * ¿La IA sigue contestando aunque ya derivó? Durante unos minutos después
 * del último mensaje (`agente.graciaTrasDerivarMin`), para que la respuesta
 * del paciente al «le pasamos su consulta a la secretaría» no quede colgada.
 * Nunca si una persona del equipo ya escribió en el chat después de derivar.
 * `margenMs` estira el plazo para el envío de una respuesta que ya se pensó.
 */
export async function enGraciaTrasDerivar(
  organizationId: string,
  conv: { id: string; handoffAt: Date | null; handoffReason: string | null; lastMessageAt: Date | null },
  opciones: { now?: Date; margenMs?: number } = {}
): Promise<boolean> {
  if (!conv.handoffAt || !DERIVA_LA_IA.has(conv.handoffReason ?? "")) return false;
  const minutos = (await vocabulario()).graciaTrasDerivarMin;
  if (!minutos) return false;
  const now = opciones.now ?? new Date();
  const base = Math.max(conv.handoffAt.getTime(), conv.lastMessageAt?.getTime() ?? 0);
  if (now.getTime() - base > minutos * 60_000 + (opciones.margenMs ?? 0)) return false;
  const [humano] = await getDb()
    .select({ id: schema.message.id })
    .from(schema.message)
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.message.conversationId, conv.id),
        eq(schema.message.direction, "out"),
        eq(schema.message.aiGenerated, false),
        gt(schema.message.createdAt, conv.handoffAt)
      )
    )
    .limit(1);
  return !humano;
}
