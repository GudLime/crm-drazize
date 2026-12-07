import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAdmin } from "@/lib/api";
import { ROL_GESTION } from "@/lib/auth/roles";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schemaPatch = z.object({ role: z.enum(["member", ROL_GESTION]) });

/** v11 — Cambiar el rol de una cuenta del equipo (solo el owner; el owner no se cambia). */
export const PATCH = withAdmin(async (session, req: Request, ctx: Params) => {
  if (session.role !== "owner") return apiError(403, "forbidden", "Solo el propietario cambia los roles");
  const { id } = await ctx.params;
  const body = await parseBody(req, schemaPatch);
  if (!body.ok) return body.response;
  const filas = await getDb()
    .update(schema.member)
    .set({ role: body.data.role })
    .where(scoped(schema.member.organizationId, session.organizationId, and(eq(schema.member.id, id), ne(schema.member.role, "owner"))))
    .returning({ id: schema.member.id, role: schema.member.role });
  if (!filas[0]) return apiError(404, "not_found", "Esa cuenta no existe o no se le puede cambiar el rol");
  return Response.json(filas[0]);
});
