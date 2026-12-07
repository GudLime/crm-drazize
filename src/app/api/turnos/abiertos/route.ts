import { withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { turnosAbiertos } from "@/server/turnos/hoy";

export const dynamic = "force-dynamic";

/** v11 — Los turnos en Preagenda o Confirmado de hoy en adelante (el tablero de Turnos). */
export const GET = withAuth(async (session) => conTurnos(async () => Response.json({ turnos: await turnosAbiertos(session.organizationId) })));
