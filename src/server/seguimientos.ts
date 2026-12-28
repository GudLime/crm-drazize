import { and, eq, isNotNull, lte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { esSeguimiento, proximaApertura, textoAlEnviar } from "@/lib/seguimiento";
import { SendError, sendText } from "@/server/inbox/send";
import { vocabulario } from "@/server/vocabulario";

/**
 * Los seguimientos de la IA que cayeron fuera de horario (`lib/seguimiento.ts`)
 * esperan en la conversación y salen cuando abre. En la base, así un deploy de
 * madrugada no los pierde. Al salir se vuelve a mirar todo: si mientras tanto
 * alguien escribió, se pausó la IA o se cerró la ventana, no sale.
 */

/** Guarda el mensaje si es un seguimiento fuera de horario. false = que salga ahora. */
export async function guardarSiEsDeMadrugada(input: {
  organizationId: string;
  conversationId: string;
  lastInboundAt: Date | null;
  lastMessageAt: Date | null;
  texto: string;
  ahora?: Date;
}): Promise<boolean> {
  const horario = (await vocabulario()).horarioSeguimiento;
  const ahora = input.ahora ?? new Date();
  if (!horario || !esSeguimiento(input, ahora)) return false;
  const para = proximaApertura(horario, ahora);
  if (!para) return false;
  await getDb()
    .update(schema.conversation)
    .set({ seguimientoTexto: input.texto, seguimientoPara: para, seguimientoGuardadoAt: ahora })
    .where(and(eq(schema.conversation.organizationId, input.organizationId), eq(schema.conversation.id, input.conversationId)));
  return true;
}

export async function enviarSeguimientosPendientes(ahora = new Date()): Promise<number> {
  const horario = (await vocabulario()).horarioSeguimiento;
  // Fuera de horario (el CRM estuvo caído, cambió el horario) siguen esperando.
  if (horario && proximaApertura(horario, ahora)) return 0;
  const c = schema.conversation;
  const db = getDb();
  const pendientes = await db.select().from(c).where(and(isNotNull(c.seguimientoPara), lte(c.seguimientoPara, ahora))).limit(100);
  let enviados = 0;
  for (const conv of pendientes) {
    // Se consume ANTES de enviar: a lo sumo una vez, aunque algo falle.
    const [mia] = await db
      .update(c)
      .set({ seguimientoTexto: null, seguimientoPara: null, seguimientoGuardadoAt: null })
      .where(and(eq(c.id, conv.id), isNotNull(c.seguimientoPara)))
      .returning({ id: c.id });
    if (!mia || !conv.seguimientoTexto) continue;
    if (!conv.aiEnabled || conv.handoffAt || conv.isTest) continue;
    if (conv.lastMessageAt && conv.seguimientoGuardadoAt && conv.lastMessageAt > conv.seguimientoGuardadoAt) continue;
    const [perfil] = await db
      .select({ enabled: schema.agentProfile.enabled })
      .from(schema.agentProfile)
      .where(eq(schema.agentProfile.organizationId, conv.organizationId))
      .limit(1);
    if (!perfil?.enabled) continue;
    try {
      await sendText({
        conversationId: conv.id,
        organizationId: conv.organizationId,
        text: horario ? textoAlEnviar(conv.seguimientoTexto, horario, ahora) : conv.seguimientoTexto,
        aiGenerated: true,
      });
      enviados++;
    } catch (err) {
      console.warn(`[seguimientos] ${conv.id}: no salió (${err instanceof SendError ? err.code : "error"})`);
    }
  }
  return enviados;
}

const CADA_MS = 60_000;
const g = globalThis as unknown as { __seguimientos?: ReturnType<typeof setInterval>; __siguiendo?: boolean };

export function iniciarSeguimientos(): void {
  if (g.__seguimientos) return;
  g.__seguimientos = setInterval(() => {
    if (g.__siguiendo) return;
    g.__siguiendo = true;
    void enviarSeguimientosPendientes()
      .catch((err) => console.error("[seguimientos] falló el barrido", err))
      .finally(() => {
        g.__siguiendo = false;
      });
  }, CADA_MS);
  g.__seguimientos.unref?.();
}
