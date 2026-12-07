import { z } from "zod";
import { apiError, parseBody, withAdmin } from "@/lib/api";
import { cambiarResponsable, cambiarSecundarios } from "@/server/responsables";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const cuerpo = z.object({
  /** El principal: una persona, `"ia"` (el agente) o `null` (nadie). */
  userId: z.string().min(1).max(60).nullable(),
  /** v10 — Los secundarios (supervisan). Si no viene, no se tocan. */
  secundarios: z.array(z.string().min(1).max(60)).max(20).optional(),
});

/** Cambiar el responsable principal y, en v10, los secundarios. Solo el admin reparte. */
export const PATCH = withAdmin(async (session, req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const ok = await cambiarResponsable(session.organizationId, id, body.data.userId, session.userId);
  if (!ok) return apiError(404, "not_found", "Esa oportunidad o ese usuario no existen");
  // Con el agente a cargo no hay secundarios; si no vino la lista, se dejan como estaban.
  const secundarios = body.data.userId === "ia" ? [] : body.data.secundarios;
  if (secundarios !== undefined && !(await cambiarSecundarios(session.organizationId, id, secundarios))) {
    return apiError(422, "invalid_body", "Alguna de esas personas no es del equipo");
  }
  return Response.json({ responsableId: body.data.userId });
});
