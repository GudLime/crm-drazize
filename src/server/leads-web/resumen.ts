import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { addDaysISO, dayIsoInTz } from "@/lib/time/slots";
import { leerAjustes } from "@/server/turnos/servicio";
import { normalizar } from "@/lib/leads-web";

/**
 * Resumen de solo lectura para la auditoría semanal de Google Ads: consultas,
 * turnos y registros de la web por origen, etapa, tipo y doctor, más lo que
 * quedó sin origen o sin atar. Sin nombres, teléfonos ni motivos: lo único
 * que identifica a alguien es el código del registro de la web (AZ-…).
 */
export type ResumenAuditoria = Awaited<ReturnType<typeof armarResumen>>;

const ETIQUETA_ESTADO: Record<string, string> = {
  recibido: "Recibido",
  en_charlas: "Conoce información",
  conoce_informacion: "Conoce información",
  visito: "Preagenda",
  reservo: "Confirmado",
  compro: "Asiste",
  perdido: "Cancela",
  no_calificado: "No calificado",
};
const ORDEN_ETAPAS = ["recibido", "conoce_informacion", "visito", "reservo", "compro"];

function contar<T>(filas: T[], clave: (f: T) => string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of filas) {
    const k = clave(f) || "Sin origen";
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

const filas = <T>(r: unknown) => r as unknown as T[];

export async function armarResumen(organizationId: string, opciones: { desde?: string; hasta?: string } = {}) {
  const db = getDb();
  const zona = (await leerAjustes(organizationId)).zonaHoraria;
  const hasta = opciones.hasta ?? dayIsoInTz(new Date(), zona);
  const desde = opciones.desde ?? addDaysISO(hasta, -6);
  const local = (col: string) => sql.raw(`to_char((${col} at time zone 'UTC' at time zone '${zona.replace(/'/g, "")}'), 'YYYY-MM-DD')`);
  // Ni las de prueba del Laboratorio ni los contactos de la empresa.
  const real = (col: string) =>
    sql.raw(`not exists (select 1 from contact e where e.id = ${col} and 'propio' = any(e.tipos_contacto))
      and (not exists (select 1 from conversation l where l.contact_id = ${col} and l.is_test = true)
        or exists (select 1 from conversation r where r.contact_id = ${col} and r.is_test = false))`);

  const consultas = filas<{ fecha: string; estado: string; origen: string | null }>(
    await db.execute(sql`
      select ${local("o.created_at")} as fecha, o.estado, o.origen
      from oportunidad o
      where o.organization_id = ${organizationId}
        and ${local("o.created_at")} between ${desde} and ${hasta}
        and (o.contact_id is null or ${real("o.contact_id")})`)
  );
  const turnos = filas<{ fecha: string; estado: string; origen: string | null; tipo: string; doctor: string }>(
    await db.execute(sql`
      select ${local("t.inicio")} as fecha, o.estado, o.origen, t.tipo_nombre as tipo, p.nombre as doctor
      from turno t
      join oportunidad o on o.id = t.oportunidad_id
      join turno_profesional p on p.id = t.profesional_id
      where t.organization_id = ${organizationId}
        and ${local("t.inicio")} between ${desde} and ${hasta}
        and ${real("t.contact_id")}`)
  );
  const leads = filas<{
    ref: string;
    fecha: string;
    creado: Date;
    nombre: string;
    apellido: string;
    origen: string | null;
    canal: string;
    con_clic: boolean;
    solo_braid: boolean;
    atado: boolean;
    etapas: string[] | null;
    doctor: string | null;
    importe: number | null;
  }>(
    await db.execute(sql`
      select l.ref, ${local("l.created_at")} as fecha, l.created_at as creado, l.nombre, l.apellido, l.origen, l.canal,
        (l.gclid is not null or l.gbraid is not null or l.wbraid is not null) as con_clic,
        (l.gclid is null and (l.gbraid is not null or l.wbraid is not null)) as solo_braid,
        (l.contact_id is not null) as atado,
        (select array_agg(c.etapa) from lead_web_conversion c where c.lead_web_id = l.id) as etapas,
        (select p.nombre from turno t join turno_profesional p on p.id = t.profesional_id
          where t.oportunidad_id = l.oportunidad_id order by t.inicio desc limit 1) as doctor,
        (select c.valor_centavos from lead_web_conversion c where c.lead_web_id = l.id and c.etapa = 'compro' limit 1) as importe
      from lead_web l
      where l.organization_id = ${organizationId}
        and ${local("l.created_at")} between ${desde} and ${hasta}
      order by l.created_at`)
  );

  // Un formulario mandado dos veces: si la misma persona (nombre de pila y
  // último apellido) quedó atada por otro ID en ±2 días, este no es una
  // alerta, es un duplicado de ese.
  const atadosCerca = filas<{ ref: string; creado: Date; nombre: string; apellido: string }>(
    await db.execute(sql`
      select l.ref, l.created_at as creado, l.nombre, l.apellido
      from lead_web l
      where l.organization_id = ${organizationId} and l.contact_id is not null
        and ${local("l.created_at")} between ${addDaysISO(desde, -2)} and ${addDaysISO(hasta, 2)}`)
  );
  const persona = (nombre: string, apellido: string) => {
    const t = normalizar(`${nombre} ${apellido}`).split(" ").filter(Boolean);
    return t.length >= 2 ? `${t[0]}|${t.at(-1)}` : null;
  };
  const duplicadoDe = (l: { ref: string; creado: Date; nombre: string; apellido: string }) => {
    const yo = persona(l.nombre, l.apellido);
    if (!yo) return null;
    const otro = atadosCerca.find(
      (a) => a.ref !== l.ref && persona(a.nombre, a.apellido) === yo && Math.abs(new Date(a.creado).getTime() - new Date(l.creado).getTime()) <= 2 * 86_400_000
    );
    return otro?.ref ?? null;
  };
  const dupDe = new Map(leads.filter((l) => !l.atado).map((l) => [l.ref, duplicadoDe(l)]));

  const etapa = (e: string) => ETIQUETA_ESTADO[e] ?? e;
  const dias: Record<string, { consultas: number; turnos: number; registrosWeb: number }> = {};
  const dia = (f: string) => (dias[f] ??= { consultas: 0, turnos: 0, registrosWeb: 0 });
  for (const c of consultas) dia(c.fecha).consultas++;
  for (const t of turnos) dia(t.fecha).turnos++;
  for (const l of leads) dia(l.fecha).registrosWeb++;

  return {
    periodo: { desde, hasta, zonaHoraria: zona },
    consultas: {
      total: consultas.length,
      sinOrigen: consultas.filter((c) => !c.origen).length,
      porOrigen: contar(consultas, (c) => c.origen),
      porEtapa: contar(consultas, (c) => etapa(c.estado)),
    },
    turnos: {
      total: turnos.length,
      primerasConsultasSinOrigen: turnos.filter((t) => /primera/i.test(t.tipo) && !t.origen).length,
      porOrigen: contar(turnos, (t) => t.origen),
      porEstado: contar(turnos, (t) => etapa(t.estado)),
      porTipo: contar(turnos, (t) => t.tipo),
      porDoctor: contar(turnos, (t) => t.doctor),
    },
    registrosWeb: {
      total: leads.length,
      atados: leads.filter((l) => l.atado).length,
      sinAtar: leads.filter((l) => !l.atado).length,
      conClic: leads.filter((l) => l.con_clic).length,
      // Sin contar los formularios repetidos de alguien que ya está atado por otro ID.
      sinAtarConClic: leads.filter((l) => !l.atado && l.con_clic && !dupDe.get(l.ref)).length,
      duplicados: leads.filter((l) => dupDe.get(l.ref)).length,
      porOrigen: contar(leads, (l) => l.origen),
      lista: leads.map((l) => {
        const hechas = (l.etapas ?? []).filter((e) => ORDEN_ETAPAS.includes(e));
        const ultima = hechas.sort((a, b) => ORDEN_ETAPAS.indexOf(b) - ORDEN_ETAPAS.indexOf(a))[0];
        return {
          idLead: l.ref,
          fecha: l.fecha,
          origen: l.origen ?? "Sin origen",
          canal: l.canal,
          conClic: l.con_clic,
          atado: l.atado,
          duplicadoDe: dupDe.get(l.ref) ?? null,
          etapa: ultima ? etapa(ultima) : null,
          doctor: l.doctor,
          // Con recuento «Una», Google no acepta GBRAID ni WBRAID: no va al archivo.
          importable: l.con_clic && !l.solo_braid,
          importe: l.importe == null ? null : l.importe / 100,
        };
      }),
    },
    porDia: Object.entries(dias)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fecha, v]) => ({ fecha, ...v })),
  };
}
