import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { apiError } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { serializeBotProfile, type BotLlm } from "@/server/bot/profile";
import { resolveAiProvider } from "@/lib/ai/provider";
import { conInstruccionesOportunidades } from "@/lib/instrucciones-oportunidades";
import { conocimientoDelAgente } from "@/server/bot/conocimiento";
import { conInstruccionesReservas } from "@/lib/reservas-bot";
import { reservasEnabled } from "@/server/reservas/flag";
import { conInstruccionesTurnos } from "@/lib/turnos";
import { turnosEnabled } from "@/server/turnos/flag";
import { leerAjustes } from "@/server/turnos/servicio";
import { vocabulario } from "@/server/vocabulario";

export const dynamic = "force-dynamic";

/**
 * Perfil del agente + knowledge base para un cerebro externo.
 * GET /api/bot/profile → {profile, kb, resources}. Sin caché: cada consulta
 * refleja lo que el dueño dejó en la UI al momento (el TTL vive del lado del
 * bot, que es quien sabe cada cuánto le conviene releer).
 */
export async function GET(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const db = getDb();
  const profiles = await db
    .select()
    .from(schema.agentProfile)
    .where(eq(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  const profile = profiles[0];
  if (!profile) {
    // Condición esperada (instancia sin perfil): el bot cae a su brief local.
    return apiError(404, "no_profile", "La instancia no tiene perfil de agente");
  }

  const kb = await db
    .select()
    .from(schema.kbEntry)
    .where(eq(schema.kbEntry.organizationId, organizationId))
    .orderBy(asc(schema.kbEntry.createdAt));

  // 036 — Con qué piensa el cerebro que no trae llave: el proxy del CRM.
  const ia = await resolveAiProvider(organizationId);
  const llm: BotLlm = ia.ok && ia.provider.model ? { path: "/api/bot/llm", model: ia.provider.model } : null;

  // 068 (War) — Las reglas de clasificación y oportunidad van siempre, después
  // de las instrucciones del negocio: son contrato con el CRM, no estilo.
  const out = serializeBotProfile(profile, kb, llm);
  // 071 — Las de edificios y tipologías son de lo inmobiliario: un restaurante
  // no las recibe. Con Reservas, las claves de la ficha que lee el CRM al reservar.
  if ((await vocabulario()).inmobiliario) {
    out.profile.instructions = conInstruccionesOportunidades(out.profile.instructions);
  }
  // 072 — Con Turnos, las claves de la ficha que lee el CRM al dar un turno (manda sobre Reservas).
  if (turnosEnabled()) {
    const { agenteEnPreagenda } = await leerAjustes(organizationId);
    out.profile.instructions = conInstruccionesTurnos(out.profile.instructions, { preagenda: agenteEnPreagenda });
  }
  else if (reservasEnabled()) out.profile.instructions = conInstruccionesReservas(out.profile.instructions);
  // La memoria de edificios (War, hasta que Edificio pasa al motor) y los
  // objetos del motor visibles para el agente van con el conocimiento.
  out.kb = (await conocimientoDelAgente(organizationId, out.kb)).texto;
  return Response.json(out);
}
