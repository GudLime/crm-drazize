import { timingSafeEqual } from "node:crypto";
import { asc } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { armarResumen } from "@/server/leads-web/resumen";

export const dynamic = "force-dynamic";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function llaveValida(dada: string | null): boolean {
  const propia = process.env.RESUMEN_AUDITORIA_KEY?.trim() ?? "";
  if (propia.length < 24 || !dada) return false;
  const a = Buffer.from(dada);
  const b = Buffer.from(propia);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 073 — Resumen de solo lectura para la auditoría semanal, con su propia
 * llave (`RESUMEN_AUDITORIA_KEY`, distinta del archivo de Google Ads y de la
 * del cerebro). Sin la variable, no existe. Sin nombres ni teléfonos.
 *   GET /api/leads-web/resumen?desde=AAAA-MM-DD&hasta=AAAA-MM-DD
 *   Header: X-API-Key: <llave>  (o ?clave=<llave>)
 */
export async function GET(req: Request) {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  if (!process.env.RESUMEN_AUDITORIA_KEY?.trim()) return new Response(null, { status: 404 });
  const url = new URL(req.url);
  const dada = req.headers.get("x-api-key") ?? url.searchParams.get("clave");
  if (!llaveValida(dada)) return new Response(null, { status: 401 });
  const desde = url.searchParams.get("desde") ?? undefined;
  const hasta = url.searchParams.get("hasta") ?? undefined;
  if ((desde && !FECHA.test(desde)) || (hasta && !FECHA.test(hasta))) {
    return Response.json({ error: { code: "fecha_invalida", message: "Las fechas van como AAAA-MM-DD" } }, { status: 422 });
  }
  // Una instancia = un negocio.
  const [org] = await getDb().select({ id: schema.organization.id }).from(schema.organization).orderBy(asc(schema.organization.createdAt)).limit(1);
  if (!org) return new Response(null, { status: 404 });
  return Response.json(await armarResumen(org.id, { desde, hasta }), { headers: { "cache-control": "no-store" } });
}
