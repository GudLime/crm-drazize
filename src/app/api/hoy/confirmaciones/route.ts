import { apiError, withGestion } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { ConfirmacionError, enviarConfirmaciones } from "@/server/turnos/hoy";

export const dynamic = "force-dynamic";

/** v11 — Manda la plantilla de confirmación a los turnos de mañana que no la recibieron. */
export const POST = withGestion(async (session) =>
  conTurnos(async () => {
    try {
      return Response.json(await enviarConfirmaciones(session.organizationId));
    } catch (e) {
      if (e instanceof ConfirmacionError) return apiError(e.status as 409, e.code, e.message);
      throw e;
    }
  })
);
