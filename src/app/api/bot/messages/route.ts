import {
  MAX_TEXT_CHARS_ANY_CHANNEL,
  TEXT_TOO_LONG_ANY_CHANNEL,
} from "@/server/channels/capabilities";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { guardarSiEsDeMadrugada } from "@/server/seguimientos";
import { SendError, sendText } from "@/server/inbox/send";
import { guardarRespuestaDePrueba } from "@/server/lab/sandbox";
import { extraerMarcasFotos } from "@/lib/motor/agente";
import { extraerMarcaPlantilla, textoConPlantilla } from "@/lib/plantillas-agente";
import { rellenarVariables, type RespuestaRapida } from "@/lib/respuestas-rapidas";
import { enviarAdjuntosDePlantilla, plantillasDelAgente } from "@/server/quick-replies";
import { avisoDeTurnoPedido, turnoDelAviso } from "@/lib/turno-pedido";
import { toHandoffReason } from "@/server/bot/handoff";
import { publish } from "@/server/events/bus";
import { turnosEnabled } from "@/server/turnos/flag";
import { vocabulario } from "@/server/vocabulario";
import { enGraciaTrasDerivar } from "@/server/bot/gracia";
import {
  enviarMediosDeRegistros,
  mediosDeRegistro,
  notaDeMedios,
  type MediosDeRegistro,
} from "@/server/motor/medios-agente";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  // 022: el tope de aquí es el del canal que más admite; el de cada canal
  // lo comprueba el envío y sale como el mismo 422 `invalid_body` de siempre.
  text: z.string().min(1).max(MAX_TEXT_CHARS_ANY_CHANNEL, TEXT_TOO_LONG_ANY_CHANNEL),
});

/**
 * Envío del cerebro externo A TRAVÉS del CRM: el token de WhatsApp nunca sale
 * de aquí. Usa el mismo camino que el composer de la bandeja (`sendText`), así
 * que el mensaje queda en el hilo marcado como IA, respeta la ventana de 24 h
 * y hereda el guard de sandbox del Laboratorio.
 *
 * 033 — En una conversación de prueba del Laboratorio (`is_test`) la
 * respuesta se GUARDA en el hilo y no se envía: es como un cerebro externo
 * contesta una corrida. Antes respondía 409 `sandbox_violation`.
 *
 * 409 tipados: ai_paused (un humano tomó la conversación) · window_closed ·
 * sandbox_violation · message_limit (022: el canal no admite más mensajes
 * hasta que el cliente escriba; hoy, el tope de TikTok).
 *
 * Motor — si el texto trae códigos [fotos:<registro>] (los lee el agente en
 * su conocimiento), se sacan del texto, se manda el texto y después, en
 * segundo plano y en orden, todas las fotos y el video de cada registro.
 */
export async function POST(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const body = await parseBody(req, bodySchema);
  if (!body.ok) return body.response;

  // Gate de handoff: el bot JAMÁS habla sobre una conversación pausada. Se
  // relee aquí porque entre que el bot pidió el contexto y armó su respuesta
  // (segundos de un LLM) el dueño pudo haber tomado la conversación.
  const db = getDb();
  const convs = await db
    .select({
      aiEnabled: schema.conversation.aiEnabled,
      handoffAt: schema.conversation.handoffAt,
      handoffReason: schema.conversation.handoffReason,
      lastMessageAt: schema.conversation.lastMessageAt,
      lastInboundAt: schema.conversation.lastInboundAt,
      isTest: schema.conversation.isTest,
    })
    .from(schema.conversation)
    .where(
      and(
        eq(schema.conversation.organizationId, organizationId),
        eq(schema.conversation.id, body.data.conversationId)
      )
    )
    .limit(1);
  const conv = convs[0];
  if (!conv) return apiError(404, "not_found", "Conversación no encontrada");
  // Recién derivada por la IA: puede contestar dentro de la gracia (con dos
  // minutos más para lo que ya estaba pensando).
  const enGracia =
    conv.handoffAt !== null &&
    (await enGraciaTrasDerivar(organizationId, { id: body.data.conversationId, ...conv }, { margenMs: 2 * 60_000 }));
  if (conv.handoffAt ? !enGracia : !conv.aiEnabled) {
    return apiError(409, "ai_paused", "La IA está en pausa en esta conversación");
  }

  // v7 — [plantilla:atajo]: el texto armado de una plantilla marcada para el agente.
  const conPlantilla = extraerMarcaPlantilla(body.data.text);
  let plantilla: RespuestaRapida | null = null;
  let textoBase = body.data.text;
  if (conPlantilla.atajo) {
    plantilla = (await plantillasDelAgente(organizationId)).find((p) => p.atajo === conPlantilla.atajo) ?? null;
    if (plantilla) {
      const [c] = await db
        .select({ name: schema.contact.name })
        .from(schema.contact)
        .innerJoin(schema.conversation, eq(schema.conversation.contactId, schema.contact.id))
        .where(eq(schema.conversation.id, body.data.conversationId))
        .limit(1);
      textoBase = textoConPlantilla(conPlantilla.texto, rellenarVariables(plantilla.texto, c?.name));
    } else {
      // Un código que no existe (o no es para el agente) no sale al cliente.
      textoBase = conPlantilla.texto;
    }
  }
  const adjuntosPlantilla = plantilla?.adjuntos ?? [];

  const marcas = extraerMarcasFotos(textoBase);
  const pedidos: MediosDeRegistro[] = [];
  for (const id of marcas.ids) {
    const r = await mediosDeRegistro(organizationId, id);
    if (r) pedidos.push(r);
  }
  const conMedios = pedidos.filter((r) => r.fotos.length || r.videos.length);
  let texto = marcas.texto;
  if (!texto) {
    if (!conMedios.length && !adjuntosPlantilla.length) return apiError(422, "invalid_body", "El mensaje quedó vacío");
    texto = conMedios.length ? `Te paso las fotos de ${conMedios.map((r) => r.titulo).join(" y ")}.` : "Te paso las fotos.";
  }

  // v11 — Con Turnos en Preagenda, el «tu cita quedó confirmada» fijo del
  // agente se cambia por el aviso del cliente (lo confirma una persona) y la
  // conversación pasa al equipo después de enviarlo.
  let turnoPedido: string | null = null;
  const voc = await vocabulario();
  if (voc.mensajeTurnoPedido && turnosEnabled()) {
    turnoPedido = turnoDelAviso(texto);
    if (turnoPedido) texto = avisoDeTurnoPedido(voc.mensajeTurnoPedido, turnoPedido);
  }
  const derivarTrasElTurno = async () => {
    if (!turnoPedido) return;
    await db
      .update(schema.conversation)
      .set({
        aiEnabled: false,
        handoffAt: new Date(),
        handoffReason: toHandoffReason("modelo"),
        handoffResumen: `Turno pedido para ${turnoPedido}: falta confirmarlo.`,
        tomadaPorUserId: null,
        tomadaAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.conversation.organizationId, organizationId), eq(schema.conversation.id, body.data.conversationId)));
    publish(organizationId, { type: "conversation.updated", data: { conversation: { id: body.data.conversationId } } });
  };

  if (conv.isTest) {
    const guardada = await guardarRespuestaDePrueba({
      organizationId,
      conversationId: body.data.conversationId,
      text: [
        texto,
        pedidos.length ? notaDeMedios(pedidos) : "",
        adjuntosPlantilla.length ? `[Plantilla «${plantilla!.atajo}»: ${adjuntosPlantilla.length} foto(s)/video(s)]` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    await derivarTrasElTurno();
    return Response.json({ messageId: guardada.messageId, status: "sent" });
  }

  // Un seguimiento a quien dejó de contestar no sale de madrugada: espera a la
  // mañana. Al cerebro se le dice que salió; el CRM se hace cargo.
  if (
    !turnoPedido &&
    (await guardarSiEsDeMadrugada({
      organizationId,
      conversationId: body.data.conversationId,
      lastInboundAt: conv.lastInboundAt,
      lastMessageAt: conv.lastMessageAt,
      texto,
    }))
  ) {
    return Response.json({ messageId: `programado:${body.data.conversationId}`, status: "scheduled" });
  }

  try {
    const result = await sendText({
      conversationId: body.data.conversationId,
      organizationId,
      text: texto,
      aiGenerated: true,
    });
    await derivarTrasElTurno();
    if (conMedios.length) {
      // En segundo plano: subir siete archivos a WhatsApp lleva segundos y el
      // cerebro no tiene que esperarlos. Van después del texto, en orden.
      void enviarMediosDeRegistros({
        organizationId,
        conversationId: body.data.conversationId,
        registros: conMedios,
      }).catch((err) => console.error("[motor] fotos del agente:", err));
    }
    if (plantilla && adjuntosPlantilla.length) {
      void enviarAdjuntosDePlantilla(organizationId, body.data.conversationId, plantilla).catch((err) =>
        console.error("[plantillas] adjuntos del agente:", err)
      );
    }
    return Response.json({ messageId: result.messageId });
  } catch (err) {
    if (err instanceof SendError) {
      if (err.code === "window_closed") {
        return apiError(409, "window_closed", err.message);
      }
      if (err.code === "sandbox_violation") {
        return apiError(409, "sandbox_violation", err.message);
      }
      if (err.code === "message_limit") {
        return apiError(409, "message_limit", err.message);
      }
      // Un texto de más de 4,096 caracteres por WhatsApp ya daba 422
      // `invalid_body` (lo cortaba el esquema): se conserva el código.
      if (err.code === "text_too_long") {
        return apiError(422, "invalid_body", err.message);
      }
      return apiError(502, err.code, err.message);
    }
    throw err;
  }
}
