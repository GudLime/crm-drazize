import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { atarAMano, candidatosDelContacto, leadDelContacto } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 073 — De dónde llegó desde la web este contacto (para el panel del chat).
 * Si no quedó atado solo, los registros que podrían ser suyos.
 */
export const GET = withAuth(async (session, _req: Request, ctx: Ctx) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const { id } = await ctx.params;
  const lead = await leadDelContacto(session.organizationId, id);
  return Response.json({ lead, candidatos: lead ? [] : await candidatosDelContacto(session.organizationId, id) });
});

const cuerpo = z.object({ leadWebId: z.string().min(1).max(40) });

/** «Sí, es esta persona»: la recepción ata el registro de la web a este contacto. */
export const POST = withAuth(async (session, req: Request, ctx: Ctx) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const { id } = await ctx.params;
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const ok = await atarAMano(session.organizationId, body.data.leadWebId, id);
  if (!ok) return apiError(409, "ya_atado", "Ese registro o este chat ya están atados");
  return Response.json({ lead: await leadDelContacto(session.organizationId, id) });
});
