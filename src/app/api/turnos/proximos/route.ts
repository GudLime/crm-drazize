import { apiError, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { proximosLibres } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** v11 — Los próximos turnos libres de un tipo, con un profesional o con cualquiera, para darlos a mano. */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const q = new URL(req.url).searchParams;
    const tipoId = q.get("tipoId");
    if (!tipoId) return apiError(422, "invalid_body", "Falta tipoId");
    const cuantos = Math.min(10, Math.max(1, Number(q.get("cuantos")) || 3));
    const libres = await proximosLibres(session.organizationId, { tipoId, profesionalId: q.get("profesionalId") || null, cuantos });
    return Response.json({ libres });
  })
);
