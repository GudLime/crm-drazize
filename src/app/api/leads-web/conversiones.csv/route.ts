import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { csvDeConversiones } from "@/lib/leads-web";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { claveGoogle, filasParaGoogle } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/**
 * 073 — El archivo que lee Google Ads (Conversiones → Cargas → Programaciones,
 * fuente HTTPS) con el usuario y la contraseña de Ajustes → Google Ads. Trae
 * todas las conversiones con gclid de clics de los últimos 90 días; Google
 * descarta las repetidas por el Order ID.
 */

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const PIDE_CLAVE = { status: 401, headers: { "www-authenticate": 'Basic realm="conversiones"' } };

export async function GET(req: Request) {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  if (!checkRateLimit(`leads-web-csv:${clientIp(req.headers)}`, { windowMs: 10 * 60 * 1000, max: 30 }).allowed) {
    return new Response(null, { status: 429 });
  }
  const auth = req.headers.get("authorization") ?? "";
  const m = auth.match(/^Basic\s+(.+)$/i);
  if (!m) return new Response(null, PIDE_CLAVE);
  const plano = Buffer.from(m[1]!, "base64").toString("utf8");
  const i = plano.indexOf(":");
  const usuario = i >= 0 ? plano.slice(0, i) : plano;
  const clave = i >= 0 ? plano.slice(i + 1) : "";
  const [ajustes] = await getDb()
    .select()
    .from(schema.leadWebAjustes)
    .where(eq(schema.leadWebAjustes.googleUsuario, usuario))
    .limit(1);
  if (!ajustes || !iguales(clave, claveGoogle(ajustes))) return new Response(null, PIDE_CLAVE);
  if (!ajustes.googleActivo) return new Response(null, { status: 404 });

  const { filas, zona } = await filasParaGoogle(ajustes.organizationId);
  return new Response(csvDeConversiones(filas, zona), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'inline; filename="conversiones.csv"',
      "cache-control": "no-store",
    },
  });
}
