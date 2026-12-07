import { withAdmin } from "@/lib/api";
import { urlSaludCerebro } from "@/server/brains/config";
import { isAiConfiguredFor } from "@/lib/ai/provider";
import { isBotKeyConfigured } from "@/server/bot/auth";
import {
  botLastSeenAt,
  computeBrainStatus,
  getBrainHealth,
} from "@/server/bot/status";
import { estadoDelDespacho } from "@/server/dispatch/estado";
import { leerEncendido } from "@/server/bot/encendido";

export const dynamic = "force-dynamic";

/**
 * «Quién responde a tus clientes»: el cerebro conectado, el despacho (021), el
 * interruptor y los avisos `sin_cerebro` y `apagado` (036). Ver
 * `server/bot/status.ts`.
 */
export const GET = withAdmin(async (session) => {
  const [rows, health, aiConfigured, dispatch] = await Promise.all([
    leerEncendido(session.organizationId).then((e) => [e]),
    getBrainHealth(urlSaludCerebro() ?? undefined),
    isAiConfiguredFor(session.organizationId),
    estadoDelDespacho(session.organizationId),
  ]);
  const status = computeBrainStatus({
    aiConfigured,
    agentEnabled: rows[0]?.enabled ?? false,
    botKeyConfigured: isBotKeyConfigured(),
    lastSeenAt: botLastSeenAt(),
    health,
    dispatch,
    now: new Date(),
  });
  return Response.json(status, { headers: { "cache-control": "no-store" } });
});
