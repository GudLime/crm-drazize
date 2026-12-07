import { apiError, withGestion } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { turnosDelPeriodo } from "@/server/analytics/turnos";
import { conTurnos } from "@/server/turnos/http";

export const dynamic = "force-dynamic";

/** v11 — Resultados de turnos del período (`desde`, `hasta`). */
export const GET = withGestion(async (session, req: Request) =>
  conTurnos(async () => {
    try {
      const period = await periodFromRequest(session.organizationId, new URL(req.url));
      return Response.json(await turnosDelPeriodo(session.organizationId, period));
    } catch (err) {
      if (err instanceof PeriodError) return apiError(422, "invalid_period", err.message);
      throw err;
    }
  })
);
