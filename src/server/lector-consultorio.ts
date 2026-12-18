import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { chatJson } from "@/lib/ai";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { esTrivial } from "@/lib/lector";
import { fechaLarga } from "@/lib/reservas-agente";
import { addDaysISO, dayIsoInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { cambiarEstadoOportunidad } from "@/server/oportunidad-historial";
import { estadoComercialDelContacto } from "@/server/oportunidades";
import { leerConfiguracion, tomarTurno } from "@/server/turnos/servicio";
import { vocabulario } from "@/server/vocabulario";

/**
 * El lector de un consultorio: lee el chat entero (lo que escribe el
 * paciente, lo que contesta la IA, lo que responde la secretaría desde el CRM
 * o desde el celular) y deja la etapa al día, conteste quien conteste.
 *
 * - «Conoce información»: ya le pasamos valores, horarios o la dirección.
 * - «Preagenda»: quedaron en un día y hora, falta que lo confirme el consultorio.
 * - «Confirmado»: el consultorio le dio el turno. Si el chat dice día, hora y
 *   doctor, el turno se carga solo en la Agenda, con una nota para revisarlo.
 *
 * Solo sube: nunca baja una etapa ni toca una consulta que ya tiene turno
 * confirmado o que vino (eso lo mueve la Agenda). Asiste lo marca una persona.
 */

const MENSAJES = 30;

const respuestaSchema = z.object({
  etapa: z.string().nullable().optional(),
  fecha: z.string().nullable().optional(),
  hora: z.string().nullable().optional(),
  doctor: z.string().nullable().optional(),
  primeraVez: z.boolean().nullable().optional(),
  paciente: z.string().nullable().optional(),
});

const RANGO: Record<string, number> = { recibido: 0, en_charlas: 1, conoce_informacion: 2, visito: 3, reservo: 4, compro: 5 };
const DESTINO: Record<string, "conoce_informacion" | "visito" | "reservo"> = {
  conoce_informacion: "conoce_informacion",
  preagenda: "visito",
  confirmado: "reservo",
};

export type LecturaConsultorio = {
  etapaAntes: string;
  etapa: "conoce_informacion" | "visito" | "reservo" | null;
  turno: { fecha: string; hora: string; profesional: string } | null;
  aplicado: boolean;
  detalle: string;
};

/** Del texto del modelo al profesional: nombre exacto, alias del cliente o una parte del nombre. */
function profesionalDe(texto: string | null | undefined, profesionales: { id: string; nombre: string }[], alias: Record<string, string>) {
  const t = (texto ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  if (!t) return null;
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
  const exacto = profesionales.find((p) => norm(p.nombre) === t);
  if (exacto) return exacto;
  for (const [a, nombre] of Object.entries(alias)) {
    if (t.includes(norm(a))) return profesionales.find((p) => norm(p.nombre) === norm(nombre)) ?? null;
  }
  const parecidos = profesionales.filter((p) => norm(p.nombre).includes(t) || t.includes(norm(p.nombre)));
  return parecidos.length === 1 ? parecidos[0]! : null;
}

export async function leerConsultorio(
  organizationId: string,
  conversationId: string,
  contactId: string,
  opciones: { ensayo?: boolean; ahora?: Date } = {}
): Promise<LecturaConsultorio | null> {
  const db = getDb();
  const ahora = opciones.ahora ?? new Date();
  const estado = await estadoComercialDelContacto(organizationId, contactId);
  const op = estado?.abierta;
  if (!op) return null;
  const antes = op.estado;
  // Con turno confirmado o ya atendido, manda la Agenda.
  if ((RANGO[antes] ?? 99) >= RANGO.reservo!) return null;

  const mensajes = (
    await db
      .select({ direction: schema.message.direction, text: schema.message.text, createdAt: schema.message.createdAt })
      .from(schema.message)
      .where(and(eq(schema.message.conversationId, conversationId), isNotNull(schema.message.text)))
      .orderBy(desc(schema.message.createdAt))
      .limit(MENSAJES)
  ).reverse();
  if (!mensajes.some((m) => m.direction === "out")) return null; // nadie le contestó todavía
  if (mensajes.every((m) => esTrivial(m.text))) return null;

  const config = await leerConfiguracion(organizationId);
  const zona = config.ajustes.zonaHoraria;
  const profesionales = config.profesionales.filter((p) => p.activo).map((p) => ({ id: p.id, nombre: p.nombre }));
  const voc = await vocabulario();
  const hoy = dayIsoInTz(ahora, zona);
  const hora = (d: Date) =>
    new Intl.DateTimeFormat("es-AR", { timeZone: zona, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  const chat = mensajes
    .map((m) => `[${hora(m.createdAt)}] ${m.direction === "in" ? "Paciente" : "Consultorio"}: ${m.text!.trim().slice(0, 500)}`)
    .join("\n");
  const alias = Object.entries(voc.aliasProfesionales)
    .map(([a, n]) => `«${a}» = ${n}`)
    .join("; ");

  const r = await chatJson(
    respuestaSchema,
    [
      {
        role: "system",
        content: [
          "Leés un chat de WhatsApp entre un consultorio médico y un paciente para saber en qué quedó el turno. NO contestás.",
          `Hoy es ${fechaLarga(hoy)}. Profesionales: ${profesionales.map((p) => p.nombre).join(", ")}.${alias ? ` En los chats los nombran así: ${alias}.` : ""}`,
          'Devolvé SOLO un JSON con {"etapa", "fecha", "hora", "doctor", "primeraVez", "paciente"}:',
          '- etapa: "confirmado" si el Consultorio le dio o le confirmó un turno con día y hora (por ejemplo «Quedamos con este día y horario», «le confirmo el turno», «le agendé el turno para…») y el paciente no lo rechazó; "preagenda" si acordaron día y hora pero el Consultorio dijo que todavía lo tiene que confirmar; "conoce_informacion" si el Consultorio ya le pasó información concreta (valores, horarios disponibles, dirección, forma de pago) y no quedó ningún turno; null si no pasó nada de eso o si el turno se canceló.',
          "- fecha (AAAA-MM-DD) y hora (HH:MM, 24 h) del turno acordado, si el chat las dice. Resolvé «mañana» o «el lunes» con la fecha del mensaje. Si no, null.",
          "- doctor: el nombre exacto de la lista si se sabe con cuál es el turno; si no, null.",
          "- primeraVez: true si es su primera consulta, false si ya se atendió antes en el consultorio, null si no se sabe.",
          "- paciente: nombre y apellido de quien se va a atender, tal como lo escribieron en el chat (puede no ser quien escribe); null si no lo dijeron.",
          "Mirá lo último que se habló: si después hablaron de otro turno, vale el último. Sin evidencia clara, null.",
        ].join("\n"),
      },
      { role: "user", content: chat },
    ],
    { organizationId, judge: true, timeoutMs: 30_000 }
  );
  if (!r.ok) {
    if (r.error === "not_configured") return null;
    throw new Error(`lector del consultorio: ${r.error}: ${r.detail}`);
  }

  const destino = DESTINO[(r.data.etapa ?? "").trim().toLowerCase()] ?? null;
  if (!destino || RANGO[destino]! <= (RANGO[antes] ?? 0)) {
    return { etapaAntes: antes, etapa: null, turno: null, aplicado: false, detalle: "sin cambios" };
  }

  // ¿Quedó un turno con día, hora y doctor?
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(r.data.fecha ?? "") ? r.data.fecha! : null;
  const horaTurno = /^\d{1,2}:\d{2}$/.test(r.data.hora ?? "") ? r.data.hora!.padStart(5, "0") : null;
  const profesional = profesionalDe(r.data.doctor, profesionales, voc.aliasProfesionales);
  const inicio = fecha && horaTurno ? zonedWallClockToUtc(fecha, horaTurno, zona) : null;
  const turnoCompleto = destino !== "conoce_informacion" && inicio && profesional && fecha! >= addDaysISO(hoy, -60) ? { fecha: fecha!, hora: horaTurno!, profesional: profesional.nombre } : null;

  const resultado: LecturaConsultorio = { etapaAntes: antes, etapa: destino, turno: turnoCompleto, aplicado: false, detalle: "" };
  if (opciones.ensayo) return { ...resultado, detalle: "ensayo" };

  // Ya tiene un turno vigente cargado: ese manda, no se duplica.
  const [vigente] = await db
    .select({ id: schema.turno.id })
    .from(schema.turno)
    .innerJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.turno.oportunidadId))
    .where(
      scoped(
        schema.turno.organizationId,
        organizationId,
        and(eq(schema.turno.contactId, contactId), gte(schema.turno.inicio, sql`${new Date(ahora.getTime() - 86_400_000).toISOString()}::timestamp`), inArray(schema.oportunidad.estado, ["visito", "reservo", "compro"]))
      )
    )
    .limit(1);

  if (turnoCompleto && !vigente && inicio) {
    const pasadas = await db
      .select({ id: schema.turno.id })
      .from(schema.turno)
      .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.contactId, contactId)))
      .limit(1);
    const primera = r.data.primeraVez ?? !pasadas.length;
    const tipo =
      config.tipos.find((t) => (primera ? /primera/i.test(t.nombre) : !/primera/i.test(t.nombre))) ?? config.tipos[0];
    const [contacto] = await db.select({ name: schema.contact.name }).from(schema.contact).where(eq(schema.contact.id, contactId)).limit(1);
    if (tipo) {
      const datos = {
        contactId,
        conversationId,
        profesionalId: profesional!.id,
        tipoId: tipo.id,
        inicio: inicio.toISOString(),
        // El nombre que dijeron en el chat; si no, el del contacto (que puede ser un apodo de WhatsApp).
        nombre: r.data.paciente?.trim().slice(0, 120) || contacto?.name || "Paciente",
        canal: "whatsapp" as const,
        notas: "Lo cargó el CRM leyendo el chat: revisá día, hora y doctor.",
        actor: { fuente: "ia" as const },
        forzarHorario: true,
        estado: destino === "visito" ? ("visito" as const) : ("reservo" as const),
      };
      try {
        await tomarTurno(organizationId, datos);
      } catch {
        // El horario ya tiene otro turno: queda como sobreturno, que lo revise la secretaría.
        await tomarTurno(organizationId, { ...datos, sobreturno: true });
      }
      console.log(`[lector] ${conversationId}: turno ${fecha} ${horaTurno} con ${profesional!.nombre} (${destino})`);
      return { ...resultado, aplicado: true, detalle: "turno cargado" };
    }
  }

  await cambiarEstadoOportunidad({ organizationId, oportunidadId: op.id, destino, actor: { fuente: "ia" } });
  console.log(`[lector] ${conversationId}: etapa ${antes} → ${destino}`);
  return { ...resultado, aplicado: true, detalle: vigente ? "etapa (ya tenía turno)" : "etapa" };
}
