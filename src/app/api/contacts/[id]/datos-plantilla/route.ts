import { withAuth } from "@/lib/api";
import { alcanceDe, noEncontrado, puedeVerContacto } from "@/server/acceso";
import { datosParaPlantilla } from "@/server/datos-plantilla";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/** v9 — Los datos del CRM para precargar las variables de una plantilla. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) => {
  const { id } = await ctx.params;
  if (!(await puedeVerContacto(alcanceDe(session), id))) return noEncontrado("Ese contacto");
  return Response.json({ datos: await datosParaPlantilla(session.organizationId, id) });
});
