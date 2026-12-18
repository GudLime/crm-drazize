import { sql } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAdmin } from "@/lib/api";
import { getDb } from "@/lib/db";
import { marcarGoogleAdsDelContacto } from "@/server/leads-web/servicio";
import { vocabulario } from "@/server/vocabulario";

export const dynamic = "force-dynamic";

const cuerpo = z.object({ ensayo: z.boolean().default(true) });

const filas = <T>(r: unknown) => r as unknown as T[];

/**
 * Pone al día el origen de las consultas que quedaron sin origen:
 * 1. Las de quien llegó por la web: el origen de su registro (y Google Ads
 *    gana en todas las suyas si hizo clic en un anuncio).
 * 2. Las de quien ya era paciente y no vino por la web: escribía antes de
 *    usar el CRM, su chat empezó con un mensaje del consultorio (un
 *    recordatorio) o su turno se cargó a mano el primer día (el cuaderno):
 *    «paciente anterior» (el nombre sale de la configuración del cliente).
 * Las de pacientes nuevos sin registro de la web quedan sin origen: esas las
 * elige la recepción. Con `ensayo`, solo cuenta.
 */
export const POST = withAdmin(async (session, req: Request) => {
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const { ensayo } = body.data;
  const org = session.organizationId;
  const anterior = (await vocabulario()).origenPacienteAnterior;
  if (!anterior) return apiError(409, "sin_configurar", "Falta configurar el origen de paciente anterior");
  const db = getDb();

  const deLaWeb = filas<{ id: string; origen: string }>(
    await db.execute(sql`
      select o.id, l.origen
      from oportunidad o
      join lateral (
        select l.origen from lead_web l
        where l.organization_id = o.organization_id and l.contact_id = o.contact_id and l.origen is not null
          and o.created_at >= l.created_at - interval '1 day'
        order by l.created_at desc limit 1
      ) l on true
      where o.organization_id = ${org} and o.origen is null`)
  );
  const conClic = filas<{ contact_id: string }>(
    await db.execute(sql`
      select distinct l.contact_id from lead_web l
      where l.organization_id = ${org} and l.contact_id is not null
        and (l.gclid is not null or l.gbraid is not null or l.wbraid is not null)`)
  );
  const anteriores = filas<{ id: string }>(
    await db.execute(sql`
      select o.id from oportunidad o
      where o.organization_id = ${org} and o.origen is null and o.contact_id is not null
        and not exists (select 1 from lead_web l where l.organization_id = o.organization_id and l.contact_id = o.contact_id)
        and (
          -- Ya escribía antes de usar el CRM.
          exists (
            select 1 from message m join conversation c on c.id = m.conversation_id
            where c.organization_id = o.organization_id and c.contact_id = o.contact_id
              and coalesce(m.wa_timestamp, m.created_at) < ${anterior.antesDe}::timestamp
          )
          -- El primer mensaje lo mandó el consultorio (un recordatorio de un turno ya dado): ya era paciente.
          or (
            select m.direction from message m join conversation c on c.id = m.conversation_id
            where c.organization_id = o.organization_id and c.contact_id = o.contact_id
            order by coalesce(m.wa_timestamp, m.created_at) asc limit 1
          ) = 'out'
          -- Sin chat y cargado a mano al empezar (los turnos del cuaderno).
          or (
            not exists (select 1 from conversation c where c.organization_id = o.organization_id and c.contact_id = o.contact_id)
            and o.created_at < ${anterior.antesDe}::timestamp + interval '1 day'
          )
        )`)
  );

  if (!ensayo) {
    for (const f of deLaWeb) {
      await db.execute(sql`update oportunidad set origen = ${f.origen}, updated_at = now() where id = ${f.id} and organization_id = ${org} and origen is null`);
    }
    for (const c of conClic) await marcarGoogleAdsDelContacto(org, c.contact_id);
    if (anteriores.length) {
      await db.execute(sql`
        update oportunidad set origen = ${anterior.nombre}, updated_at = now()
        where organization_id = ${org} and origen is null and id in (${sql.join(anteriores.map((a) => sql`${a.id}`), sql`, `)})`);
    }
  }
  const [{ n: quedan }] = filas<{ n: number }>(
    await db.execute(sql`select count(*)::int as n from oportunidad where organization_id = ${org} and origen is null`)
  ) as [{ n: number }];
  return Response.json({
    ensayo,
    deLaWeb: deLaWeb.length,
    contactosConClic: conClic.length,
    pacientesAnteriores: anteriores.length,
    origenPacienteAnterior: anterior.nombre,
    quedanSinOrigen: quedan,
  });
});
