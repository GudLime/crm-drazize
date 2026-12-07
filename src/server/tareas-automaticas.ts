import { and, eq, gte, inArray, isNull, ne } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { aplicaAlOrigen, completarMensaje, esAutomatizacion, instanteRelativo, sugerencias, vencimiento } from "@/lib/sugerencias";
import { todayInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import type { TipoTarea } from "@/lib/ventas";
import { businessTimezone } from "@/server/analytics/period";
import { listarPlantillas } from "@/server/plantillas-tareas";
import { contexto, insertarTareaDeSugerencia } from "@/server/sugerencias";

/**
 * 0061 — Tareas que se crean solas al asignar (cambios 23/11, punto 4a): las
 * plantillas con situación «Al asignarle responsable», filtradas por el origen
 * de la oportunidad. Se llama desde `aplicarResponsable`.
 *
 * - De nadie a una persona: crea la tarea a su nombre (si ya hay una abierta de
 *   esa plantilla, no crea otra).
 * - De una persona a otra: las abiertas de esas plantillas pasan a la nueva.
 * - A la IA o a nadie: nada.
 *
 * Nunca rompe la asignación: si algo falla, se registra y sigue.
 */
export async function tareasAlAsignar(input: {
  organizationId: string;
  oportunidadId: string;
  antes: { userId: string | null; ia: boolean };
  despues: { userId: string | null; ia: boolean };
}): Promise<void> {
  const { organizationId, oportunidadId, antes, despues } = input;
  if (despues.ia || !despues.userId) return;
  try {
    const plantillas = (await listarPlantillas(organizationId)).filter((p) => p.situacion === "al_asignar" && p.activa);
    if (!plantillas.length) return;
    const db = getDb();
    const t = schema.tareaVenta;
    const ids = plantillas.map((p) => p.id);

    if (antes.userId) {
      await db
        .update(t)
        .set({ responsableUserId: despues.userId, updatedAt: new Date() })
        .where(
          scoped(t.organizationId, organizationId, eq(t.oportunidadId, oportunidadId), inArray(t.plantillaId, ids), eq(t.estado, "realizar"))
        );
      return;
    }

    const [o] = await db
      .select({
        origen: schema.oportunidad.origen,
        contactId: schema.oportunidad.contactId,
        contacto: schema.contact.name,
        vendedor: schema.user.name,
      })
      .from(schema.oportunidad)
      .leftJoin(schema.contact, eq(schema.contact.id, schema.oportunidad.contactId))
      .leftJoin(schema.user, eq(schema.user.id, despues.userId))
      .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, oportunidadId)))
      .limit(1);
    if (!o) return;
    const aplican = plantillas.filter((p) => aplicaAlOrigen(p, o.origen));
    if (!aplican.length) return;

    const yaAbiertas = new Set(
      (
        await db
          .select({ plantillaId: t.plantillaId })
          .from(t)
          .where(
            and(
              eq(t.organizationId, organizationId),
              eq(t.oportunidadId, oportunidadId),
              inArray(t.plantillaId, aplican.map((p) => p.id)),
              ne(t.estado, "listo")
            )
          )
      ).map((x) => x.plantillaId)
    );
    const tz = await businessTimezone(organizationId);
    const ahora = new Date();
    const hoy = todayInTz(ahora, tz);
    const primero = (n: string | null) => n?.trim().split(/\s+/)[0] ?? null;
    const nuevas = aplican
      .filter((p) => !yaAbiertas.has(p.id))
      .map((p) => {
        // v9 — «A los N minutos/horas» desde que se asigna.
        const relativo = instanteRelativo(p.vence, ahora.toISOString());
        const dia = vencimiento(p.vence, hoy, null) ?? hoy;
        // Para hoy, vence ya (es lo primero que hay que hacer); otro día, a las 10.
        const fecha = relativo
          ? new Date(relativo)
          : dia === hoy
            ? ahora
            : (zonedWallClockToUtc(dia, "10:00", tz) ?? ahora);
        const vals = { nombre: primero(o.contacto), vendedor: primero(o.vendedor) };
        return {
          id: newId("tareaVenta"),
          organizationId,
          titulo: completarMensaje(p.nombre, vals) || p.nombre,
          tipo: p.tipo as TipoTarea,
          estado: "realizar" as const,
          fecha,
          comentarios: p.mensaje
            ? completarMensaje(p.mensaje, vals) || null
            : null,
          contactId: o.contactId,
          oportunidadId,
          responsableUserId: despues.userId,
          plantillaId: p.id,
        };
      });
    if (nuevas.length) await db.insert(t).values(nuevas);
  } catch (err) {
    console.error("[tareas-automaticas] no se pudo crear la tarea al asignar", err);
  }
}

/**
 * v9 — Las automatizaciones (plantillas en modo «Automatización», salvo las
 * «al asignar»): un barrido cada 10 minutos recorre las oportunidades
 * abiertas con movimiento en los últimos 30 días y, si se cumple la
 * situación de una automatización (con su filtro de origen), crea la tarea
 * sola, con el vencimiento de la plantilla. Una vez por oportunidad y etapa
 * (`tarea_automatica_creada`): aunque se borre la tarea, no vuelve.
 */
const CADA_MS = 10 * 60_000;
const g = globalThis as unknown as { __automatizaciones?: ReturnType<typeof setInterval>; __automatizando?: boolean };

export function iniciarAutomatizaciones(): void {
  if (g.__automatizaciones) return;
  g.__automatizaciones = setInterval(() => void barrerAutomatizaciones(), CADA_MS);
  g.__automatizaciones.unref?.();
}

export async function barrerAutomatizaciones(): Promise<number> {
  if (g.__automatizando) return 0;
  g.__automatizando = true;
  let creadas = 0;
  try {
    const db = getDb();
    const orgs = await db
      .selectDistinct({ id: schema.tareaPlantilla.organizationId })
      .from(schema.tareaPlantilla)
      .where(and(eq(schema.tareaPlantilla.modo, "automatizacion"), eq(schema.tareaPlantilla.activa, true)));
    for (const { id: organizationId } of orgs) {
      const plantillas = (await listarPlantillas(organizationId)).filter(
        (p) => p.activa && esAutomatizacion(p) && p.situacion !== "al_asignar"
      );
      if (!plantillas.length) continue;
      const ops = await db
        .select({ id: schema.oportunidad.id, estado: schema.oportunidad.estado })
        .from(schema.oportunidad)
        .where(
          scoped(
            schema.oportunidad.organizationId,
            organizationId,
            isNull(schema.oportunidad.cerradaAt),
            gte(schema.oportunidad.ultimaInteraccion, new Date(Date.now() - 30 * 86_400_000))
          )
        )
        .limit(500);
      for (const op of ops) {
        try {
          const c = await contexto(organizationId, op.id);
          if (!c) continue;
          const hechas = new Set(
            (
              await db
                .select({ plantillaId: schema.tareaAutomaticaCreada.plantillaId })
                .from(schema.tareaAutomaticaCreada)
                .where(
                  and(
                    eq(schema.tareaAutomaticaCreada.oportunidadId, op.id),
                    eq(schema.tareaAutomaticaCreada.estado, op.estado)
                  )
                )
            ).map((x) => x.plantillaId)
          );
          const aCrear = sugerencias(plantillas, c.ctx, 100, { automaticas: true }).filter((s) => !hechas.has(s.plantillaId));
          for (const s of aCrear) {
            // Primero la marca: si dos barridos se cruzan, uno solo crea.
            const marca = await db
              .insert(schema.tareaAutomaticaCreada)
              .values({ organizationId, oportunidadId: op.id, plantillaId: s.plantillaId, estado: op.estado })
              .onConflictDoNothing()
              .returning({ id: schema.tareaAutomaticaCreada.plantillaId });
            if (!marca.length) continue;
            await insertarTareaDeSugerencia(organizationId, op.id, s, {
              tz: c.tz,
              contactId: c.o.contactId,
              responsableUserId: c.o.responsableUserId,
            });
            creadas += 1;
          }
        } catch (err) {
          console.error("[automatizaciones] oportunidad", op.id, err instanceof Error ? err.message : err);
        }
      }
    }
    if (creadas) console.log(`[automatizaciones] ${creadas} tarea(s) creada(s)`);
  } catch (err) {
    console.error("[automatizaciones] barrido:", err instanceof Error ? err.message : err);
  } finally {
    g.__automatizando = false;
  }
  return creadas;
}
