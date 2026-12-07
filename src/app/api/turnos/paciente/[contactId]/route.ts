import { withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { historialDelPaciente } from "@/server/turnos/paciente";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ contactId: string }> };

/** v11 — Los turnos de un paciente y lo que se desprende de ellos. */
export const GET = withAuth(async (session, _req: Request, ctx: Params) =>
  conTurnos(async () => {
    const { contactId } = await ctx.params;
    return Response.json(await historialDelPaciente(session.organizationId, contactId));
  })
);
