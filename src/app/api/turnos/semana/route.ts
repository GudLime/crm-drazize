import { withAuth } from "@/lib/api";
import { dayIsoInTz } from "@/lib/time/slots";
import { conTurnos } from "@/server/turnos/http";
import { leerAjustes, turnosDeLaSemana } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** v11 — Los turnos de la semana de una fecha (de lunes a viernes, más el fin de semana si se atiende). Sin fecha, esta semana. */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const pedida = new URL(req.url).searchParams.get("fecha");
    const fecha = pedida ?? dayIsoInTz(new Date(), (await leerAjustes(session.organizationId)).zonaHoraria);
    return Response.json(await turnosDeLaSemana(session.organizationId, fecha));
  })
);
