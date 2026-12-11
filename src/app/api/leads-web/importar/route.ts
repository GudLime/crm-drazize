import { z } from "zod";
import { parseBody, withAdmin } from "@/lib/api";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { filaDePlanillaSchema, importarPlanilla } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

const cuerpo = z.object({ filas: z.array(filaDePlanillaSchema).min(1).max(500) });

/** 073 — Importa los registros de la planilla que usaba la recepción antes del CRM (solo quien configura). */
export const POST = withAdmin(async (session, req: Request) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  return Response.json(await importarPlanilla(session.organizationId, body.data.filas));
});
