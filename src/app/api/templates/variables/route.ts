import { z } from "zod";
import { parseBody, withGestion, withAuth } from "@/lib/api";
import { entradaValida, MAX_VARIABLES } from "@/lib/plantilla-mapeo";
import { guardarMapeoGlobal, leerMapeoGlobal } from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

/** v10 — Qué dato va en cada número ({{1}}, {{2}}…) para todas las plantillas. */
export const GET = withAuth(async (session) => {
  return Response.json({ mapeo: await leerMapeoGlobal(session.organizationId) });
});

const schemaGlobal = z.object({
  mapeo: z
    .array(z.string().max(220).refine((e) => entradaValida(e) && e !== "manual", "Dato desconocido"))
    .max(MAX_VARIABLES),
});

export const PUT = withGestion(async (session, req: Request) => {
  const body = await parseBody(req, schemaGlobal);
  if (!body.ok) return body.response;
  return Response.json({ mapeo: await guardarMapeoGlobal(session.organizationId, body.data.mapeo) });
});
