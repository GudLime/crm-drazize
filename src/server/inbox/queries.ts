import { and, desc, eq, gt, sql, type SQL } from "drizzle-orm";
import { aOportunidadDeLista, type OportunidadDeLista } from "@/lib/bandeja-archivo";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isWindowOpen, replyWindow, windowRemainingMs } from "@/server/inbox/window";
import { capabilitiesFor, windowMsFor } from "@/server/channels/capabilities";
import type { ConversationDto } from "@/lib/types";
import { pantallaOculta } from "@/lib/vocabulario";
import { vocabulario } from "@/server/vocabulario";

/**
 * 018 — El anuncio de origen viaja con la conversación. La llave única
 * (organización, conversación) garantiza a lo más una fila por renglón, así
 * que el LEFT JOIN no multiplica la lista.
 */
const anuncioDeLaConversacion = and(
  eq(schema.adAttribution.organizationId, schema.conversation.organizationId),
  eq(schema.adAttribution.conversationId, schema.conversation.id)
);

const anuncioDeLista = {
  id: schema.adAttribution.id,
  headline: schema.adAttribution.headline,
  sourceId: schema.adAttribution.sourceId,
  sourceType: schema.adAttribution.sourceType,
};

function aAnuncioDeLista(
  fila: {
    id: string | null;
    headline: string | null;
    sourceId: string | null;
    sourceType: string | null;
  } | null
): ConversationDto["anuncio"] {
  // Sin fila, drizzle devuelve el objeto con todo en null (o null a secas).
  if (!fila?.id) return null;
  return {
    headline: fila.headline,
    sourceId: fila.sourceId,
    sourceType: fila.sourceType,
  };
}

export async function listConversations(
  organizationId: string,
  since?: Date,
  /** Visibilidad por rol / filtro por responsable (`server/acceso.ts`). */
  visibles?: SQL
): Promise<ConversationDto[]> {
  const db = getDb();
  // 064 — `organization_id` primero: es la primera columna de
  // `message_org_conv_idx`. Sin ella Postgres recorre TODOS los mensajes por
  // cada conversación de la lista (segundos con unas decenas de miles).
  const previewSql = sql<string | null>`(
    select coalesce(m.text, m.type)
    from message m
    where m.organization_id = ${schema.conversation.organizationId}
      and m.conversation_id = ${schema.conversation.id}
    order by m.created_at desc
    limit 1
  )`;
  const stageSql = sql<string | null>`(
    select s.name from lead l
    join pipeline_stage s on s.id = l.stage_id
    where l.contact_id = ${schema.contact.id}
    limit 1
  )`;

  // v8 — La oportunidad que representa al contacto en la lista: la abierta,
  // y si no hay, la última cerrada.
  const oportunidadSql = sql<OportunidadDeLista | null>`(
    select json_build_object('estado', o.estado, 'origen', o.origen, 'cerradaAt', (extract(epoch from o.cerrada_at) * 1000)::bigint)
    from oportunidad o
    where o.organization_id = ${schema.conversation.organizationId}
      and o.contact_id = ${schema.contact.id}
    order by (o.cerrada_at is null) desc, o.updated_at desc
    limit 1
  )`;

  // v11 — Ya vino alguna vez (un turno que asistió): la etiqueta «Paciente».
  const pacienteSql = sql<boolean>`exists(
    select 1 from turno t
    join oportunidad o on o.id = t.oportunidad_id
    where t.organization_id = ${schema.conversation.organizationId}
      and t.contact_id = ${schema.contact.id}
      and o.estado = 'compro'
  )`;

  // Turnos — con qué doctor se atiende: el elegido a mano o el de su último turno.
  const doctorSql = sql<{ id: string; nombre: string; orden: number; aMano: boolean } | null>`(
    select json_build_object('id', p.id, 'nombre', p.nombre, 'orden', p.orden, 'aMano', ${schema.contact.profesionalId} is not null)
    from turno_profesional p
    where p.organization_id = ${schema.conversation.organizationId}
      and p.id = coalesce(
        ${schema.contact.profesionalId},
        (select t.profesional_id from turno t
          where t.organization_id = ${schema.conversation.organizationId} and t.contact_id = ${schema.contact.id}
          order by t.inicio desc limit 1)
      )
  )`;

  const rows = await db
    .select({
      conversation: schema.conversation,
      contact: schema.contact,
      preview: previewSql,
      stageName: stageSql,
      anuncio: anuncioDeLista,
      oportunidad: oportunidadSql,
      paciente: pacienteSql,
      doctor: doctorSql,
    })
    .from(schema.conversation)
    .innerJoin(
      schema.contact,
      eq(schema.conversation.contactId, schema.contact.id)
    )
    .leftJoin(schema.adAttribution, anuncioDeLaConversacion)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.isTest, false),
        since ? gt(schema.conversation.updatedAt, since) : undefined,
        visibles
      )
    )
    .orderBy(desc(sql`coalesce(${schema.conversation.lastMessageAt}, ${schema.conversation.createdAt})`));

  // Cambios 26/11 — Con el Pipeline oculto (un restaurante), la etapa del
  // embudo no se muestra: confundía con las etapas de la reserva.
  const sinEmbudo = pantallaOculta(await vocabulario(), "pipeline");
  return rows.map((r) => {
    const dto = serializeConversation(
      r.conversation,
      r.contact,
      r.preview,
      sinEmbudo ? null : r.stageName,
      aAnuncioDeLista(r.anuncio),
      aOportunidadDeLista(r.oportunidad, r.conversation.lastInboundAt)
    );
    return { ...dto, contact: { ...dto.contact, ...(r.paciente ? { paciente: true } : {}), doctor: r.doctor ?? null } };
  });
}



export async function getConversation(
  organizationId: string,
  conversationId: string
) {
  const db = getDb();
  const rows = await db
    .select({
      conversation: schema.conversation,
      contact: schema.contact,
      anuncio: anuncioDeLista,
    })
    .from(schema.conversation)
    .innerJoin(
      schema.contact,
      eq(schema.conversation.contactId, schema.contact.id)
    )
    .leftJoin(schema.adAttribution, anuncioDeLaConversacion)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.id, conversationId)
      )
    )
    .limit(1);
  const row = rows[0];
  return row ? { ...row, anuncio: aAnuncioDeLista(row.anuncio) } : null;
}

export async function listMessages(
  organizationId: string,
  conversationId: string,
  since?: Date
) {
  const db = getDb();
  return db
    .select({ message: schema.message, media: schema.mediaAsset })
    .from(schema.message)
    .leftJoin(
      schema.mediaAsset,
      eq(schema.message.mediaAssetId, schema.mediaAsset.id)
    )
    .where(
      scoped(
        schema.message.organizationId,
        organizationId,
        eq(schema.message.conversationId, conversationId),
        since ? gt(schema.message.createdAt, since) : undefined
      )
    )
    .orderBy(schema.message.createdAt);
}

export function serializeConversation(
  c: typeof schema.conversation.$inferSelect,
  contact: typeof schema.contact.$inferSelect,
  preview: string | null = null,
  stageName: string | null = null,
  anuncio: ConversationDto["anuncio"] = null,
  oportunidad: ConversationDto["oportunidad"] = null
): ConversationDto {
  const caps = capabilitiesFor(c.channel);
  // 024: la extensión humana solo existe en los canales que la declaran.
  const reply =
    caps.humanAgentWindowMs !== null
      ? replyWindow(c.channel, c.lastInboundAt)
      : null;
  return {
    id: c.id,
    channel: c.channel,
    contact: {
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      deLaEmpresa: (contact.tiposContacto ?? []).includes("propio"),
    },
    stageName,
    oportunidad,
    aiEnabled: c.aiEnabled,
    handoffAt: c.handoffAt?.toISOString() ?? null,
    handoffReason: c.handoffReason,
    lastInboundAt: c.lastInboundAt?.toISOString() ?? null,
    lastMessageAt: c.lastMessageAt?.toISOString() ?? null,
    unreadCount: c.unreadCount,
    // 022: la ventana es la del canal (48 h en TikTok, 24 en los demás).
    windowOpen: isWindowOpen(c.lastInboundAt, new Date(), windowMsFor(c.channel)),
    windowRemainingMs: windowRemainingMs(
      c.lastInboundAt,
      new Date(),
      windowMsFor(c.channel)
    ),
    humanWindow: reply
      ? { open: reply.humanAgentTag, remainingMs: reply.humanAgentTag ? reply.operatorRemainingMs : 0 }
      : null,
    composer: {
      media: caps.outboundMedia,
      structured: caps.structuredMessages,
      // 039: la UI solo ofrece «Responder» donde el canal cita.
      quoteReply: caps.quoteReplies,
    },
    preview,
    anuncio,
  };
}

export async function updateConversation(
  organizationId: string,
  conversationId: string,
  patch: { aiEnabled?: boolean; reactivate?: boolean; markRead?: boolean; markUnread?: boolean }
) {
  const db = getDb();
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.aiEnabled !== undefined) set.aiEnabled = patch.aiEnabled;
  if (patch.reactivate) {
    set.handoffAt = null;
    set.handoffReason = null;
    // 0052 — Con la IA de vuelta, deja de ser una derivación.
    set.handoffResumen = null;
    set.tomadaPorUserId = null;
    set.tomadaAt = null;
    set.aiEnabled = patch.aiEnabled ?? true;
  }
  if (patch.markRead) set.unreadCount = 0;
  // Como en WhatsApp: «Marcar como no leído» deja al menos uno sin leer.
  if (patch.markUnread) set.unreadCount = sql`greatest(${schema.conversation.unreadCount}, 1)`;

  const updated = await db
    .update(schema.conversation)
    .set(set)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.id, conversationId)
      )
    )
    .returning();
  return updated[0] ?? null;
}
