import { withAuth } from "@/lib/api";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { leadDelContacto } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/** 073 — De dónde llegó desde la web este contacto (para el panel del chat). */
export const GET = withAuth(async (session, _req: Request, ctx: { params: Promise<{ id: string }> }) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const { id } = await ctx.params;
  return Response.json({ lead: await leadDelContacto(session.organizationId, id) });
});
