import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { actualizarDatosTurno } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const schema = z
  .object({
    nombre: z.string().min(1).max(120).optional(),
    tipoId: z.string().min(1).max(40).optional(),
    notas: z.string().max(500).nullable().optional(),
    medioPago: z.enum(["efectivo", "transferencia"]).nullable().optional(),
    notaInterna: z.string().max(1000).nullable().optional(),
    notaRespuesta: z.string().max(1000).nullable().optional(),
  })
  .strict();

/** Corregir los datos de un turno (paciente, tipo, nota) y lo de la Turnera (pago y notas internas). */
export const PATCH = withAuth(async (session, req: Request, ctx: Params) =>
  conTurnos(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    await actualizarDatosTurno(session.organizationId, id, body.data);
    return Response.json({ ok: true });
  })
);
