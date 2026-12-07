import { z } from "zod";
import { apiError, parseBody, withGestion } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { businessTimezone } from "@/server/analytics/period";
import { HASTA, horaDeApagado, leerEncendido, problemaDelCerebro } from "@/server/bot/encendido";

export const dynamic = "force-dynamic";

/** v11 — ¿Está atendiendo la IA? Lo lee el menú de quien gestiona. */
export const GET = withGestion(async (session) => Response.json(await leerEncendido(session.organizationId)));

const schemaPut = z.object({ enabled: z.boolean(), hasta: z.enum(HASTA).default("apagar") });

/**
 * v11 — Prender la IA (hasta que la apaguen, hasta mañana a las 8 o hasta el
 * lunes a las 8) o apagarla. Para el rol de gestión, que no edita el agente.
 */
export const PUT = withGestion(async (session, req: Request) => {
  const body = await parseBody(req, schemaPut);
  if (!body.ok) return body.response;
  if (body.data.enabled) {
    const problema = await problemaDelCerebro();
    if (problema) return apiError(409, "sin_cerebro", problema);
  }
  const hasta = body.data.enabled ? horaDeApagado(body.data.hasta, new Date(), await businessTimezone(session.organizationId)) : null;
  const filas = await getDb()
    .update(schema.agentProfile)
    .set({ enabled: body.data.enabled, encendidoHasta: hasta, updatedAt: new Date() })
    .where(scoped(schema.agentProfile.organizationId, session.organizationId))
    .returning({ id: schema.agentProfile.id });
  if (!filas[0]) return apiError(404, "not_found", "Perfil no encontrado");
  return Response.json(await leerEncendido(session.organizationId));
});
