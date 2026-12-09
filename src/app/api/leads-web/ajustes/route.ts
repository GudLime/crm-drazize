import { z } from "zod";
import { parseBody, withAdmin } from "@/lib/api";
import { getEnv } from "@/lib/env";
import { ETAPAS_GOOGLE } from "@/lib/leads-web";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import {
  ajustesDe,
  claveGoogle,
  conversionesDe,
  guardarAjustes,
  resumenLeads,
  ultimasConversiones,
} from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/** 073 — Ajustes → Google Ads: la dirección para la web, el archivo para Google y los nombres de las conversiones. */
export const GET = withAdmin(async (session) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const a = await ajustesDe(session.organizationId);
  const conversiones = await conversionesDe(session.organizationId, a);
  const base = getEnv().APP_BASE_URL.replace(/\/+$/, "");
  return Response.json({
    endpointWeb: `${base}/api/leads-web/${a.clave}`,
    sitios: a.sitios,
    googleActivo: a.googleActivo,
    archivo: `${base}/api/leads-web/conversiones.csv`,
    usuario: a.googleUsuario,
    contrasena: claveGoogle(a),
    moneda: a.moneda,
    filaEjemplo: a.filaEjemplo,
    conversiones: ETAPAS_GOOGLE.map((etapa) => ({ etapa, ...conversiones[etapa] })),
    ultimas: await ultimasConversiones(session.organizationId),
    resumen: await resumenLeads(session.organizationId),
  });
});

const putSchema = z.object({
  sitios: z.string().max(1000).optional(),
  googleActivo: z.boolean().optional(),
  moneda: z.string().trim().length(3).optional(),
  conversiones: z
    .record(z.string(), z.object({ nombre: z.string().trim().max(100).optional(), activa: z.boolean().optional() }))
    .optional(),
  filaEjemplo: z.boolean().optional(),
  renovarClaveGoogle: z.boolean().optional(),
});

export const PUT = withAdmin(async (session, req: Request) => {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;
  const d = body.data;
  if (d.conversiones) {
    d.conversiones = Object.fromEntries(Object.entries(d.conversiones).filter(([k]) => (ETAPAS_GOOGLE as readonly string[]).includes(k)));
  }
  await guardarAjustes(session.organizationId, d);
  return Response.json({ ok: true, conversiones: await conversionesDe(session.organizationId) });
});
