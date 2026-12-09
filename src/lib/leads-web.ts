import { z } from "zod";
import type { EstadoOportunidad } from "@/lib/ventas";

/**
 * 073 — Leads de la web y conversiones para Google Ads: lo que no toca la
 * base. El servidor (`src/server/leads-web/`) y las pruebas usan esto mismo.
 */

/** Lo que manda la web (el mismo cuerpo que recibía la planilla). Todo recortado y opcional salvo el código y el nombre. */
export const leadWebEntranteSchema = z.object({
  id: z.string().trim().min(4).max(24),
  nombre: z.string().trim().min(1).max(60),
  apellido: z.string().trim().max(60).optional().default(""),
  canal: z.string().trim().max(40).optional().default("WhatsApp"),
  telefono: z.string().trim().max(40).optional(),
  motivo: z.string().trim().max(80).optional(),
  boton: z.string().trim().max(60).optional(),
  origen: z.string().trim().max(80).optional(),
  keyword: z.string().trim().max(120).optional(),
  campana: z.string().trim().max(120).optional(),
  click_id: z.string().trim().max(260).optional(),
  ga_cid: z.string().trim().max(60).optional(),
  /** Trampa para bots: una persona nunca la llena. */
  hp: z.string().max(200).optional(),
  ms: z.number().optional(),
});
export type LeadWebEntrante = z.infer<typeof leadWebEntranteSchema>;

/** «gclid:XXX» → { gclid: "XXX" }. La web marca de qué tipo es el identificador. */
export function identificadorDeClic(clickId: string | undefined | null): { gclid: string | null; gbraid: string | null; wbraid: string | null } {
  const vacio = { gclid: null, gbraid: null, wbraid: null };
  const v = (clickId ?? "").trim();
  if (!v) return vacio;
  const m = v.match(/^(gclid|gbraid|wbraid):(.+)$/i);
  if (!m) return { ...vacio, gclid: v };
  const tipo = m[1]!.toLowerCase() as "gclid" | "gbraid" | "wbraid";
  return { ...vacio, [tipo]: m[2]!.trim() };
}

export function canalDeLaWeb(canal: string | undefined): "whatsapp" | "llamada" {
  return /llamad|tel/i.test(canal ?? "") ? "llamada" : "whatsapp";
}

/**
 * El origen del CRM para lo que calculó el sitio. Devuelve candidatos en
 * orden: se queda el primero que exista en Ajustes → Orígenes.
 */
export function origenesCandidatos(origenWeb: string | null | undefined, hayClic: boolean): string[] {
  const o = (origenWeb ?? "").trim().toLowerCase();
  if (hayClic || /^anuncio google/.test(o)) return ["Google Ads", "Página Web"];
  if (/^anuncio (facebook|instagram|meta|fb|ig)/.test(o)) return ["Meta Ads", "Facebook", "Instagram", "Página Web"];
  if (/perfil de empresa|maps/.test(o)) return ["Google Maps", "Google", "Página Web"];
  if (/redes \(.*instagram/.test(o)) return ["Instagram", "Página Web"];
  if (/redes \(.*(facebook|fb\.)/.test(o)) return ["Facebook", "Página Web"];
  return ["Página Web"];
}

/**
 * Si dos orígenes chocan, gana Google Ads (decisión del consultorio, 9/12):
 * el origen nuevo pisa al que había solo si es Google Ads, o si no había.
 */
export function origenQueQueda(actual: string | null | undefined, nuevo: string | null | undefined): string | null {
  const a = actual?.trim() || null;
  const n = nuevo?.trim() || null;
  if (!n) return a;
  if (!a) return n;
  return esGoogleAds(n) && !esGoogleAds(a) ? n : a;
}

export function esGoogleAds(origen: string | null | undefined): boolean {
  return normalizar(origen ?? "") === "google ads";
}

/** Sin tildes, minúsculas, un espacio: para comparar nombres y frases. */
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** El código de la web dentro del mensaje: «(ref. AZ-R3CA5E)». */
export function refDelMensaje(texto: string | null | undefined): string | null {
  const m = (texto ?? "").match(/\bref\.?\s*:?\s*([A-Z][A-Z0-9]{1,3}-[A-Z0-9]{5,8})\b/i);
  return m ? m[1]!.toUpperCase() : null;
}

/** ¿El mensaje es el que arma la web? */
export function vieneDeLaWeb(texto: string | null | undefined): boolean {
  return /vengo de la pagina web/.test(normalizar(texto ?? ""));
}

/** «Hola, soy Juan Pérez, vengo de…» → «juan perez». */
export function nombreDelMensaje(texto: string | null | undefined): string | null {
  const m = normalizar(texto ?? "").match(/\bsoy ([a-zñ][a-zñ' -]{1,60}?)(?: vengo de| quiero|$)/);
  return m ? m[1]!.trim() : null;
}

/** Las etapas que se le pasan a Google Ads, en orden del embudo. */
export const ETAPAS_GOOGLE: readonly EstadoOportunidad[] = ["recibido", "conoce_informacion", "visito", "reservo", "compro"];

export type ConversionConfig = { nombre: string; activa: boolean };

/** El nombre por defecto de cada conversión: el de la etapa en esta instancia, con «(CRM)». */
export function conversionesConfiguradas(
  guardadas: Record<string, { nombre?: string; activa?: boolean }>,
  nombreEtapa: (estado: EstadoOportunidad) => string
): Record<EstadoOportunidad, ConversionConfig> {
  const out = {} as Record<EstadoOportunidad, ConversionConfig>;
  for (const e of ETAPAS_GOOGLE) {
    const g = guardadas[e] ?? {};
    out[e] = { nombre: g.nombre?.trim() || `${nombreEtapa(e)} (CRM)`, activa: g.activa ?? true };
  }
  return out;
}

export type FilaConversion = {
  gclid: string;
  nombre: string;
  ocurrioAt: Date;
  valorCentavos: number | null;
  moneda: string;
  orderId: string;
};

/** «2026-12-09 14:05:00» en la zona del negocio. */
export function horaDePared(d: Date, zona: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zona,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function celda(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * El archivo de conversiones desde clics de Google Ads (plantilla «Conversions
 * from clicks»): la zona en la primera fila, la hora de pared en cada una.
 */
export function csvDeConversiones(filas: readonly FilaConversion[], zona: string): string {
  const lineas = [
    `Parameters:TimeZone=${zona}`,
    "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID",
  ];
  for (const f of filas) {
    lineas.push(
      [
        celda(f.gclid),
        celda(f.nombre),
        horaDePared(f.ocurrioAt, zona),
        f.valorCentavos === null ? "" : (f.valorCentavos / 100).toFixed(2),
        f.valorCentavos === null ? "" : f.moneda,
        celda(f.orderId),
      ].join(",")
    );
  }
  return lineas.join("\r\n") + "\r\n";
}

/** El Order ID de una etapa: el código del lead y la etapa. Google deduplica con esto. */
export function orderIdDe(ref: string, etapa: string): string {
  return `${ref}-${etapa.toUpperCase()}`;
}

/** Google Ads no acepta conversiones de clics de más de 90 días. */
export const VIGENCIA_CLIC_DIAS = 90;
