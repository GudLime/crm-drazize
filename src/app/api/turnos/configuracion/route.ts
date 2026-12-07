import { apiError, parseBody, withGestion } from "@/lib/api";
import { veTodo } from "@/lib/auth/roles";
import { conTurnos } from "@/server/turnos/http";
import { configuracionParaPantalla, configuracionSchema, guardarConfiguracion } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

/** 072 — Ajustes → Turnos: el consultorio, los profesionales con su horario y los tipos de consulta. */
export const GET = withGestion(async (session) =>
  conTurnos(async () =>
    Response.json({ ...(await configuracionParaPantalla(session.organizationId)), puedeEditar: veTodo(session.role) })
  )
);

export const PUT = withGestion(async (session, req: Request) =>
  conTurnos(async () => {
    if (!veTodo(session.role)) return apiError(403, "forbidden", "Solo quien administra cambia estos ajustes");
    const body = await parseBody(req, configuracionSchema);
    if (!body.ok) return body.response;
    await guardarConfiguracion(session.organizationId, body.data);
    return Response.json({ ...(await configuracionParaPantalla(session.organizationId)), puedeEditar: true });
  })
);
