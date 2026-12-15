import { and, desc, eq, gte, ilike, isNull, lte } from "drizzle-orm";
import { withAdmin } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { nombreDelMensaje, parecidoDeNombres } from "@/lib/leads-web";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";

export const dynamic = "force-dynamic";

const DIA = 86_400_000;

/**
 * 073 — Diagnóstico de solo lectura: los registros de la web que no quedaron
 * atados a un chat, con los «vengo de la página web» que entraron cerca y el
 * motivo por el que no se ataron. No cambia nada.
 */
export const GET = withAdmin(async (session, req: Request) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const dias = Math.min(Number(new URL(req.url).searchParams.get("dias") ?? 60) || 60, 120);
  const db = getDb();
  const org = session.organizationId;
  const leads = await db
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        org,
        isNull(schema.leadWeb.contactId),
        gte(schema.leadWeb.createdAt, new Date(Date.now() - dias * DIA))
      )
    )
    .orderBy(desc(schema.leadWeb.createdAt));
  const filas = [];
  for (const l of leads) {
    const clic = Boolean(l.gclid || l.gbraid || l.wbraid);
    let motivo = "llamada (se ata al dar el turno)";
    let candidatos: Array<{
      contacto: string | null;
      nombreEnMensaje: string | null;
      minutos: number;
      parecido: number;
      atadoAOtro: boolean;
    }> = [];
    if (l.canal === "whatsapp") {
      const msgs = await db
        .select({
          texto: schema.message.text,
          at: schema.message.waTimestamp,
          contactId: schema.conversation.contactId,
          perfil: schema.contact.name,
        })
        .from(schema.message)
        .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
        .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
        .where(
          and(
            eq(schema.message.organizationId, org),
            eq(schema.message.direction, "in"),
            ilike(schema.message.text, "%vengo de la p_gina web%"),
            gte(schema.message.waTimestamp, new Date(l.createdAt.getTime() - DIA)),
            lte(schema.message.waTimestamp, new Date(l.createdAt.getTime() + 2 * DIA))
          )
        )
        .limit(50);
      const completo = `${l.nombre} ${l.apellido}`;
      for (const m of msgs) {
        const nombre = nombreDelMensaje(m.texto ?? "");
        const [otro] = await db
          .select({ id: schema.leadWeb.id })
          .from(schema.leadWeb)
          .where(scoped(schema.leadWeb.organizationId, org, eq(schema.leadWeb.contactId, m.contactId)))
          .limit(1);
        candidatos.push({
          contacto: m.perfil,
          nombreEnMensaje: nombre,
          minutos: Math.round(((m.at?.getTime() ?? 0) - l.createdAt.getTime()) / 60_000),
          parecido: Math.max(
            nombre ? parecidoDeNombres(completo, nombre) : 0,
            m.perfil ? parecidoDeNombres(completo, m.perfil) : 0
          ),
          atadoAOtro: Boolean(otro),
        });
      }
      candidatos = candidatos
        .sort((a, b) => b.parecido - a.parecido || Math.abs(a.minutos) - Math.abs(b.minutos))
        .slice(0, 5);
      const buenos = candidatos.filter((c) => c.parecido >= 2);
      motivo = !candidatos.length
        ? "ningún «vengo de la página web» cerca"
        : buenos.length === 0
          ? "hay mensajes de la web cerca, pero con otro nombre"
          : buenos.every((c) => c.atadoAOtro)
            ? "el chat ya está atado a otro registro"
            : buenos.some((c) => c.minutos < -10 || c.minutos > 24 * 60)
              ? "el mensaje está fuera de la ventana de 24 h"
              : "otro";
    }
    filas.push({
      ref: l.ref,
      fecha: l.createdAt.toISOString(),
      canal: l.canal,
      clic,
      origen: l.origen,
      nombre: `${l.nombre} ${l.apellido}`.trim(),
      motivo,
      candidatos,
    });
  }
  const porMotivo: Record<string, { total: number; conClic: number }> = {};
  for (const f of filas) {
    const m = (porMotivo[f.motivo] ??= { total: 0, conClic: 0 });
    m.total++;
    if (f.clic) m.conClic++;
  }
  return Response.json({
    dias,
    sinAtar: filas.length,
    conClic: filas.filter((f) => f.clic).length,
    porMotivo,
    filas,
  });
});
