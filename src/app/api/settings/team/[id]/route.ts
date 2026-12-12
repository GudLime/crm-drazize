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

/**
 * Quitar una cuenta del equipo (solo el owner; el owner no se quita). Se
 * cierran sus sesiones y, si no está en otra organización, se borra la
 * cuenta: lo que hizo queda en el historial sin su nombre.
 */
export const DELETE = withAdmin(async (session, _req: Request, ctx: Params) => {
  if (session.role !== "owner") return apiError(403, "forbidden", "Solo el propietario quita cuentas");
  const { id } = await ctx.params;
  const db = getDb();
  const [fila] = await db
    .delete(schema.member)
    .where(scoped(schema.member.organizationId, session.organizationId, and(eq(schema.member.id, id), ne(schema.member.role, "owner"))))
    .returning({ userId: schema.member.userId });
  if (!fila) return apiError(404, "not_found", "Esa cuenta no existe o no se puede quitar");
  await db.delete(schema.session).where(eq(schema.session.userId, fila.userId));
  const [otra] = await db.select({ id: schema.member.id }).from(schema.member).where(eq(schema.member.userId, fila.userId)).limit(1);
  if (!otra) await db.delete(schema.user).where(eq(schema.user.id, fila.userId));
  return new Response(null, { status: 204 });
});
