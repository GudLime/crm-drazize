import { withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { borrarBloqueo } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const DELETE = withAuth(async (session, _req: Request, ctx: Params) =>
  conTurnos(async () => {
    const { id } = await ctx.params;
    await borrarBloqueo(session.organizationId, id);
    return Response.json({ ok: true });
  })
);
