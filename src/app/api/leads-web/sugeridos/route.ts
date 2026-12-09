import { withAuth } from "@/lib/api";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { llamadasSugeridas } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/** 073 — Las llamadas de la web con ese nombre que todavía no tienen turno (al cargar uno a mano). */
export const GET = withAuth(async (session, req: Request) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const nombre = new URL(req.url).searchParams.get("nombre") ?? "";
  return Response.json({ llamadas: await llamadasSugeridas(session.organizationId, nombre) });
});
