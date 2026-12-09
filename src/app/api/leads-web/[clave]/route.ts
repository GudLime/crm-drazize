import { leadWebEntranteSchema } from "@/lib/leads-web";
import { checkRateLimit, clientIp } from "@/lib/rate-limit";
import { leadsWebDisabledResponse, leadsWebEnabled } from "@/server/leads-web/flag";
import { organizacionDeClave, registrarLeadWeb, sitiosPermitidos } from "@/server/leads-web/servicio";

export const dynamic = "force-dynamic";

/**
 * 073 — El sitio del negocio manda acá cada persona que abre WhatsApp (o
 * elige llamar) desde su formulario. Público: lo llama el navegador del
 * visitante. Lo cuidan la clave de la dirección, los sitios permitidos, un
 * tope por IP y la trampa para bots. Llega como `text/plain` (sin preflight,
 * igual que la planilla); la respuesta casi nunca se lee.
 */

const MAX_BYTES = 4096;
const LIMITE = { windowMs: 10 * 60 * 1000, max: 30 };

function cors(origen: string | null, permitido: boolean): Record<string, string> {
  return permitido && origen
    ? { "access-control-allow-origin": origen, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "origin" }
    : {};
}

async function permitidoPara(clave: string, origen: string | null) {
  const ajustes = await organizacionDeClave(clave);
  if (!ajustes) return { ajustes: null, permitido: false };
  const sitios = sitiosPermitidos(ajustes);
  const o = (origen ?? "").replace(/\/+$/, "").toLowerCase();
  return { ajustes, permitido: sitios.length > 0 && sitios.includes(o) };
}

export async function OPTIONS(req: Request, ctx: { params: Promise<{ clave: string }> }) {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const { clave } = await ctx.params;
  const origen = req.headers.get("origin");
  const { permitido } = await permitidoPara(clave, origen);
  return new Response(null, { status: permitido ? 204 : 403, headers: cors(origen, permitido) });
}

export async function POST(req: Request, ctx: { params: Promise<{ clave: string }> }) {
  if (!leadsWebEnabled()) return leadsWebDisabledResponse();
  const { clave } = await ctx.params;
  const origen = req.headers.get("origin");
  const { ajustes, permitido } = await permitidoPara(clave, origen);
  if (!ajustes) return new Response(null, { status: 404 });
  if (!permitido) return new Response(null, { status: 403 });
  const headers = cors(origen, true);

  if (!checkRateLimit(`leads-web:${clientIp(req.headers)}`, LIMITE).allowed) {
    return new Response(null, { status: 429, headers });
  }
  const texto = await req.text().catch(() => "");
  if (!texto || texto.length > MAX_BYTES) return new Response(null, { status: 413, headers });
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(texto);
  } catch {
    return new Response(null, { status: 400, headers });
  }
  const d = leadWebEntranteSchema.safeParse(cuerpo);
  if (!d.success) return new Response(null, { status: 422, headers });
  // Un bot llenó la trampa: se le contesta igual, sin guardar nada.
  if (d.data.hp?.trim()) return new Response(null, { status: 204, headers });

  const resultado = await registrarLeadWeb(ajustes.organizationId, d.data);
  return Response.json({ ok: true, resultado }, { status: resultado === "nuevo" ? 201 : 200, headers });
}
