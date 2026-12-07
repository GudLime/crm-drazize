import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { avisarConversaciones } from "@/server/oportunidades";
import { conTurnos } from "@/server/turnos/http";
import { ACCIONES_TURNO, cambiarEstadoTurno } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({ accion: z.enum(ACCIONES_TURNO) });

/** v11 — Confirmar, Asistió, Ausente, Cancelar o Deshacer un turno desde la agenda. */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) =>
  conTurnos(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    const r = await cambiarEstadoTurno(session.organizationId, id, body.data.accion, { fuente: "persona", userId: session.userId });
    if (r.contactId) await avisarConversaciones(session.organizationId, r.contactId);
    return Response.json({ estado: r.estado });
  })
);
