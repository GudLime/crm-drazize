import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { reprogramarTurno } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  inicio: z.string().min(1),
  profesionalId: z.string().min(1).max(40).nullable().optional(),
});

/** 072 — Reprogramar un turno (y, si se pide, pasarlo a otro profesional). El estado va por la oportunidad. */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) =>
  conTurnos(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    await reprogramarTurno(session.organizationId, id, body.data);
    return Response.json({ ok: true });
  })
);
