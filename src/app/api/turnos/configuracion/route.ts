import { apiError, parseBody, withAdmin } from "@/lib/api";
import { canConfigure } from "@/lib/auth/roles";
import { conTurnos } from "@/server/turnos/http";
import { configuracionParaPantalla, configuracionSchema, guardarConfiguracion } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** 072 — Ajustes → Turnos: el consultorio, los profesionales con su horario y los tipos de consulta. */
export const GET = withAdmin(async (session) =>
  conTurnos(async () =>
    Response.json({ ...(await configuracionParaPantalla(session.organizationId)), puedeEditar: canConfigure(session.role) })
  )
);

export const PUT = withAdmin(async (session, req: Request) =>
  conTurnos(async () => {
    if (!canConfigure(session.role)) return apiError(403, "forbidden", "Solo quien administra cambia estos ajustes");
    const body = await parseBody(req, configuracionSchema);
    if (!body.ok) return body.response;
    await guardarConfiguracion(session.organizationId, body.data);
    return Response.json({ ...(await configuracionParaPantalla(session.organizationId)), puedeEditar: true });
  })
);
