import { apiError, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { huecosLibres, leerConfiguracion } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** 072 — Los inicios libres de un profesional para un tipo, un día: para cargar un turno a mano. */
export const GET = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const q = new URL(req.url).searchParams;
    const profesionalId = q.get("profesionalId");
    const tipoId = q.get("tipoId");
    const fecha = q.get("fecha");
    if (!profesionalId || !tipoId || !fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return apiError(422, "invalid_body", "Faltan profesionalId, tipoId o fecha (AAAA-MM-DD)");
    }
    const config = await leerConfiguracion(session.organizationId);
    const tipo = config.tipos.find((t) => t.id === tipoId);
    if (!tipo) return apiError(404, "not_found", "Ese tipo de consulta no existe");
    const libres = await huecosLibres(session.organizationId, {
      config,
      profesionalIds: [profesionalId],
      tipo,
      desdeFecha: fecha,
      hastaFecha: fecha,
      ahora: new Date(),
      ignorarSobreturnos: true,
    });
    return Response.json({ inicios: libres.map((l) => l.inicio) });
  })
);
