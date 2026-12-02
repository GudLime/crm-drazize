import { parseBody, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { bloqueoSchema, crearBloqueo, listarBloqueos } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** 072 — Los bloqueos de los próximos `dias` (por defecto 60). */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const dias = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get("dias")) || 60));
    const desde = new Date();
    const hasta = new Date(desde.getTime() + dias * 86_400_000);
    return Response.json({ bloqueos: await listarBloqueos(session.organizationId, desde, hasta) });
  })
);

/** 072 — Bloquear un rato (vacaciones, congreso, feriado). Sin profesional, todo el consultorio. */
export const POST = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const body = await parseBody(req, bloqueoSchema);
    if (!body.ok) return body.response;
    return Response.json({ bloqueo: await crearBloqueo(session.organizationId, body.data) }, { status: 201 });
  })
);
