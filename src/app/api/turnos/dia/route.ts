import { withAuth } from "@/lib/api";
import { dayIsoInTz } from "@/lib/time/slots";
import { conTurnos } from "@/server/turnos/http";
import { leerAjustes, turnosDelDia } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** 072 — Los turnos de un día por profesional, con sus franjas y bloqueos. Sin fecha, hoy. */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const pedida = new URL(req.url).searchParams.get("fecha");
    const fecha = pedida ?? dayIsoInTz(new Date(), (await leerAjustes(session.organizationId)).zonaHoraria);
    return Response.json(await turnosDelDia(session.organizationId, fecha));
  })
);
