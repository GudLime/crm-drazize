import { withGestion } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { leerHoy } from "@/server/turnos/hoy";

export const dynamic = "force-dynamic";

/** v11 — La pantalla Hoy: preagendas, chats que esperan y confirmaciones de mañana. */
export const GET = withGestion(async (session) => conTurnos(async () => Response.json(await leerHoy(session.organizationId))));
