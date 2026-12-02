import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { contactoParaTurno, tomarTurno } from "@/server/turnos/servicio";

export const dynamic = "force-dynamic";

const schema = z.object({
  nombre: z.string().trim().min(1).max(120),
  telefono: z.string().trim().max(40).nullable().optional(),
  contactId: z.string().min(1).nullable().optional(),
  profesionalId: z.string().min(1).max(40),
  tipoId: z.string().min(1).max(40),
  /** Instante UTC del inicio. */
  inicio: z.string().min(1),
  /** Solo administrativas: nunca motivos clínicos. */
  notas: z.string().trim().max(500).nullable().optional(),
  /** Un turno por teléfono puede ir fuera del horario o del aviso mínimo (nunca encima de otro). */
  forzarHorario: z.boolean().optional(),
});

/** 072 — Un turno cargado a mano (teléfono, mostrador). Misma regla de ocupación. */
export const POST = withAuth(async (session, req: Request) =>
  conTurnos(async () => {
    const body = await parseBody(req, schema);
    if (!body.ok) return body.response;
    const d = body.data;
    const contactId = d.contactId ?? (await contactoParaTurno(session.organizationId, { nombre: d.nombre, telefono: d.telefono }));
    const turno = await tomarTurno(session.organizationId, {
      contactId,
      profesionalId: d.profesionalId,
      tipoId: d.tipoId,
      inicio: d.inicio,
      nombre: d.nombre,
      canal: d.telefono ? "telefono" : "manual",
      notas: d.notas ?? null,
      actor: { fuente: "persona", userId: session.userId },
      forzarHorario: d.forzarHorario ?? false,
    });
    return Response.json({ turno }, { status: 201 });
  })
);
