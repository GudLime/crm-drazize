import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withGestion } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { entradaValida } from "@/lib/plantilla-mapeo";
import { countVariables } from "@/lib/templates";
import { leerMapeoGlobal, serializeTemplate } from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  mapeo: z.array(z.string().max(220).refine(entradaValida, "Dato desconocido")).max(10),
});

/** v9 — Guardar qué dato del CRM va en cada variable de la plantilla. */
export const PATCH = withGestion(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, patchSchema);
  if (!body.ok) return body.response;
  const db = getDb();
  const where = scoped(schema.template.organizationId, session.organizationId, eq(schema.template.id, id));
  const [t] = await db.select().from(schema.template).where(where).limit(1);
  if (!t) return apiError(404, "not_found", "Plantilla no encontrada");
  const mapeo = body.data.mapeo.slice(0, countVariables(t.body));
  const [actualizada] = await db.update(schema.template).set({ mapeo }).where(where).returning();
  const global = await leerMapeoGlobal(session.organizationId);
  return Response.json({ template: serializeTemplate(actualizada ?? { ...t, mapeo }, global) });
});
