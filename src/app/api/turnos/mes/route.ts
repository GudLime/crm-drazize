import { withAuth } from "@/lib/api";
import { dayIsoInTz } from "@/lib/time/slots";
import { conTurnos } from "@/server/turnos/http";
import { leerAjustes, turnosDelMes } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** v11 — El mes por día y por profesional: turnos dados, lugares, libres y bloqueos. Sin mes, el actual. */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const pedido = new URL(req.url).searchParams.get("mes");
    const mes = pedido ?? dayIsoInTz(new Date(), (await leerAjustes(session.organizationId)).zonaHoraria).slice(0, 7);
    return Response.json(await turnosDelMes(session.organizationId, mes));
  })
);
