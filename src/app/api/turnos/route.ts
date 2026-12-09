import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { conTurnos } from "@/server/turnos/http";
import { contactoParaTurno, tomarTurno } from "@/server/turnos/servicio";
import { leadsWebEnabled } from "@/server/leads-web/flag";
import { vincularManual } from "@/server/leads-web/servicio";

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
  /** v11 — Va encima de otro turno. */
  sobreturno: z.boolean().optional(),
  /** v11 — El rango elegido en la agenda, si no es la duración del tipo. */
  duracionMinutos: z.number().int().min(5).max(8 * 60).nullable().optional(),
  /** v11 — De dónde llegó (Ajustes → Orígenes). */
  origen: z.string().trim().max(80).nullable().optional(),
  /** 073 — La llamada de la web que le corresponde (la eligió la recepción). */
  leadWebId: z.string().min(1).max(40).nullable().optional(),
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
      sobreturno: d.sobreturno ?? false,
      duracionMinutos: d.duracionMinutos ?? null,
      origen: d.origen ?? null,
    });
    if (d.leadWebId && leadsWebEnabled()) {
      try {
        await vincularManual({ organizationId: session.organizationId, leadWebId: d.leadWebId, contactId, oportunidadId: turno.oportunidadId });
      } catch (err) {
        console.warn("[leads-web] no se ató la llamada:", err instanceof Error ? err.message : err);
      }
    }
    return Response.json({ turno }, { status: 201 });
  })
);
