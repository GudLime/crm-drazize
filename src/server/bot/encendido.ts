import { and, isNotNull, lte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, dayIsoInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { leerConfigDespacho, urlSaludCerebro } from "@/server/brains/config";
import { getBrainHealth } from "@/server/bot/status";

/**
 * v11 — El interruptor de la IA con «hasta». Prendida con hora de apagado
 * (mañana a las 8, el lunes a las 8), pasada esa hora cuenta como apagada y
 * se guarda así: el despacho, el estado y el menú leen lo mismo.
 */

export type Encendido = { enabled: boolean; hasta: string | null };

export async function leerEncendido(organizationId: string, ahora = new Date()): Promise<Encendido> {
  const [p] = await getDb()
    .select({ enabled: schema.agentProfile.enabled, hasta: schema.agentProfile.encendidoHasta })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  if (!p) return { enabled: false, hasta: null };
  if (p.enabled && p.hasta && p.hasta <= ahora) {
    await getDb()
      .update(schema.agentProfile)
      .set({ enabled: false, encendidoHasta: null, updatedAt: ahora })
      .where(
        scoped(
          schema.agentProfile.organizationId,
          organizationId,
          and(isNotNull(schema.agentProfile.encendidoHasta), lte(schema.agentProfile.encendidoHasta, ahora))
        )
      );
    return { enabled: false, hasta: null };
  }
  return { enabled: p.enabled, hasta: p.enabled && p.hasta ? p.hasta.toISOString() : null };
}

export const HASTA = ["apagar", "maniana", "lunes"] as const;
export type Hasta = (typeof HASTA)[number];

/** La hora de apagado: null = hasta que alguien la apague; mañana a las 8; el próximo lunes a las 8. */
export function horaDeApagado(hasta: Hasta, ahora: Date, zona: string): Date | null {
  if (hasta === "apagar") return null;
  const hoy = dayIsoInTz(ahora, zona);
  const diaSemana = new Date(`${hoy}T12:00:00Z`).getUTCDay();
  const dias = hasta === "maniana" ? 1 : ((8 - diaSemana) % 7) || 7;
  return zonedWallClockToUtc(addDaysISO(hoy, dias), "08:00", zona);
}

/** Por qué no se puede encender el agente, o `null` si hay cerebro sano. */
export async function problemaDelCerebro(): Promise<string | null> {
  const despacho = leerConfigDespacho();
  if (!despacho.active) {
    return despacho.problem === "sin_llave"
      ? "Falta BOT_API_KEY: sin ella el CRM no puede despacharle a tu agente."
      : despacho.problem === "url"
        ? "BRAIN_DISPATCH_URL no es una dirección válida."
        : "No hay un agente conectado. Conéctalo (BRAIN_DISPATCH_URL) y vuelve a encenderlo.";
  }
  const salud = await getBrainHealth(urlSaludCerebro() ?? undefined);
  if (salud && !salud.reachable) {
    return `Tu agente (${despacho.host}) no contesta. Revisa que esté corriendo y vuelve a intentar.`;
  }
  return null;
}

