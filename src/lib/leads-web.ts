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

/** «Motivo: columna lumbar.» → «columna lumbar». */
export function motivoDelMensaje(texto: string | null | undefined): string | null {
  const m = normalizar(texto ?? "").match(/\bmotivo ([a-zñ][a-zñ0-9 ]{1,60})$/);
  return m ? m[1]!.trim() : null;
}

function palabrasDeNombre(s: string): string[] {
  return normalizar(s)
    .split(" ")
    .filter((p) => p.length > 1);
}

/**
 * Qué tan bien se parecen dos nombres: 3 si son iguales (sin tildes ni
 * mayúsculas), 2 si todas las palabras del más corto están en el otro y son al
 * menos dos («Juan Pérez» y «Juan Carlos Pérez»), 0 si no.
 */
export function parecidoDeNombres(a: string, b: string): number {
  const pa = palabrasDeNombre(a);
  const pb = palabrasDeNombre(b);
  if (!pa.length || !pb.length) return 0;
  if (pa.join(" ") === pb.join(" ")) return 3;
  const [corto, largo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  return corto.length >= 2 && corto.every((p) => largo.includes(p)) ? 2 : 0;
}

/**
 * 073 — El mismo nombre de pila («Mariángeles» y «Mariángeles Parlante»):
 * la primera palabra, de al menos tres letras. Solo para la regla de respaldo
 * (número nuevo que no mandó el mensaje de la web), nunca sola.
 */
export function mismoNombreDePila(a: string | null | undefined, b: string | null | undefined): boolean {
  const pa = palabrasDeNombre(a ?? "")[0];
  const pb = palabrasDeNombre(b ?? "")[0];
  return Boolean(pa && pb && pa.length >= 3 && pa === pb);
}

/**
 * Regla de respaldo: se ata sola si el primer mensaje llega hasta 6 h después
 * del registro; hasta 48 h, solo se sugiere («¿Es esta persona?»).
 */
export const VENTANA_NUMERO_NUEVO_MS = 6 * 3_600_000;
export const VENTANA_SUGERENCIA_MS = 48 * 3_600_000;

export type CandidatoLead = { id: string; nombre: string; apellido: string; motivo: string | null; createdAt: Date };

/**
 * 073 — Sin código en el mensaje, el registro de la web que le corresponde al
 * chat: el nombre del «Hola, soy …» (o, si no se parece a ninguno, el nombre
 * del perfil de WhatsApp), con desempate por el motivo y, al final, por la
 * hora más cercana al mensaje.
 */
export function elegirLead<C extends CandidatoLead>(
  candidatos: readonly C[],
  d: { nombreMensaje: string | null; perfil: string | null; motivo: string | null; at: Date }
): C | null {
  let mejor: { c: C; puntos: number; distancia: number } | null = null;
  for (const c of candidatos) {
    const completo = `${c.nombre} ${c.apellido}`;
    const porMensaje = d.nombreMensaje ? parecidoDeNombres(completo, d.nombreMensaje) : 0;
    const porPerfil = d.perfil ? parecidoDeNombres(completo, d.perfil) : 0;
    let puntos = porMensaje >= 2 ? porMensaje * 10 : porPerfil >= 2 ? porPerfil * 5 : 0;
    if (!puntos) continue;
    if (d.motivo && c.motivo && normalizar(c.motivo) === d.motivo) puntos += 1;
    const distancia = Math.abs(d.at.getTime() - c.createdAt.getTime());
    if (!mejor || puntos > mejor.puntos || (puntos === mejor.puntos && distancia < mejor.distancia)) {
      mejor = { c, puntos, distancia };
    }
  }
  return mejor?.c ?? null;
}

export type MensajeCandidato = {
  conversationId: string;
  contactId: string;
  texto: string;
  /** El nombre del perfil de WhatsApp del contacto. */
  perfil: string | null;
  at: Date;
};

/**
 * El otro sentido de `elegirLead`: el registro de la web ya está y se busca el
 * chat que le corresponde entre los «Hola, soy …, vengo de la página web».
 * Sirve cuando el registro llega después del mensaje (el celular frenó el
 * envío al abrir WhatsApp) o cuando el chat entró como historia importada.
 * Mismos puntos que `elegirLead`; en un empate, el mensaje más cercano.
 */
export function elegirMensaje<M extends MensajeCandidato>(
  lead: { nombre: string; apellido: string; motivo: string | null; createdAt: Date },
  mensajes: readonly M[]
): M | null {
  const completo = `${lead.nombre} ${lead.apellido}`;
  let mejor: { m: M; puntos: number; distancia: number } | null = null;
  for (const m of mensajes) {
    if (!vieneDeLaWeb(m.texto)) continue;
    const nombre = nombreDelMensaje(m.texto);
    const porMensaje = nombre ? parecidoDeNombres(completo, nombre) : 0;
    const porPerfil = m.perfil ? parecidoDeNombres(completo, m.perfil) : 0;
    let puntos = porMensaje >= 2 ? porMensaje * 10 : porPerfil >= 2 ? porPerfil * 5 : 0;
    if (!puntos) continue;
    const motivo = motivoDelMensaje(m.texto);
    if (motivo && lead.motivo && normalizar(lead.motivo) === motivo) puntos += 1;
    const distancia = Math.abs(m.at.getTime() - lead.createdAt.getTime());
    if (!mejor || puntos > mejor.puntos || (puntos === mejor.puntos && distancia < mejor.distancia)) {
      mejor = { m, puntos, distancia };
    }
  }
  return mejor?.m ?? null;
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
  /** Uno solo de los tres identificadores de clic; los otros dos, null. */
  gclid: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  nombre: string;
  ocurrioAt: Date;
  valorCentavos: number | null;
  moneda: string;
  orderId: string;
};

/**
 * El identificador de clic que va al archivo: uno solo, el gclid si está, si
 * no el gbraid y si no el wbraid. Null si no hay ninguno.
 */
export function clicParaGoogle(l: { gclid: string | null; gbraid: string | null; wbraid: string | null }) {
  if (l.gclid) return { gclid: l.gclid, gbraid: null, wbraid: null };
  if (l.gbraid) return { gclid: null, gbraid: l.gbraid, wbraid: null };
  if (l.wbraid) return { gclid: null, gbraid: null, wbraid: l.wbraid };
  return null;
}

/**
 * El identificador que va al archivo: por ahora solo el gclid. Las acciones
 * de conversión cuentan «Una» por clic, y con ese recuento Google no acepta
 * GBRAID ni WBRAID (lo rechazó el 12/12).
 */
export function clicParaElArchivo(l: { gclid: string | null }) {
  return l.gclid ? { gclid: l.gclid, gbraid: null, wbraid: null } : null;
}

/** Por qué un registro con clic de anuncio no va al archivo, o null si va. */
export function motivoNoImportable(l: { gclid: string | null; gbraid: string | null; wbraid: string | null }): string | null {
  if (l.gclid || !(l.gbraid || l.wbraid)) return null;
  return "No importable: solo tiene GBRAID o WBRAID, y con recuento «Una» Google no los acepta";
}

/**
 * La hora que va al archivo. Las importadas de la planilla no tienen segundos
 * (17:08:00) y pueden quedar antes del clic hecho en ese mismo minuto: van al
 * final del minuto (17:08:59). Nunca antes de la etapa anterior del mismo
 * registro ni después de ahora.
 */
export function horaParaGoogle(d: Date, previa: Date | null, ahora: Date): Date {
  const sinSegundos = d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  let t = sinSegundos ? d.getTime() + 59_000 : d.getTime();
  if (previa) t = Math.max(t, previa.getTime());
  return new Date(Math.min(t, ahora.getTime()));
}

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

/** El desfasaje de la zona en ese instante: «-03:00». */
export function desfasajeDeZona(d: Date, zona: string): string {
  const nombre =
    new Intl.DateTimeFormat("en-US", { timeZone: zona, timeZoneName: "longOffset" })
      .formatToParts(d)
      .find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = nombre.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  if (!m) return "+00:00";
  return `${m[1]}${m[2]!.padStart(2, "0")}:${m[3] ?? "00"}`;
}

/** «2026-12-09 19:30:00-03:00»: la hora de pared con la zona adentro. */
export function horaConZona(d: Date, zona: string): string {
  return `${horaDePared(d, zona)}${desfasajeDeZona(d, zona)}`;
}

/**
 * El archivo de conversiones desde clics de Google Ads (plantilla «Conversions
 * from clicks»). La primera fila son los encabezados: la conexión HTTPS nueva
 * de Google Ads no acepta la fila «Parameters:TimeZone=…», así que la zona va
 * dentro de cada hora. GBRAID y WBRAID van al final; cada fila lleva uno solo
 * de los tres identificadores y los otros dos vacíos.
 */
export const ENCABEZADOS_GOOGLE =
  "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID,GBRAID,WBRAID";

export function csvDeConversiones(filas: readonly FilaConversion[], zona: string): string {
  const lineas = [ENCABEZADOS_GOOGLE];
  for (const f of filas) {
    lineas.push(
      [
        celda(f.gclid ?? ""),
        celda(f.nombre),
        horaConZona(f.ocurrioAt, zona),
        f.valorCentavos === null ? "" : montoParaGoogle(f.valorCentavos),
        f.valorCentavos === null ? "" : f.moneda,
        celda(f.orderId),
        celda(f.gbraid ?? ""),
        celda(f.wbraid ?? ""),
      ].join(",")
    );
  }
  return lineas.join("\r\n") + "\r\n";
}

/** 120000 si es entero, 1234.50 si tiene centavos. */
function montoParaGoogle(centavos: number): string {
  return centavos % 100 === 0 ? String(centavos / 100) : (centavos / 100).toFixed(2);
}

/**
 * La fila de prueba para configurar la conexión HTTPS de Google Ads, que no
 * deja seguir sin al menos una fila: ayer a las 12 en la zona del negocio (una
 * fecha válida y no futura). No es una conversión: no se guarda.
 */
export function filaDeEjemplo(nombreConversion: string, zona: string, ahora = new Date()): FilaConversion {
  const [y, m, d] = horaDePared(new Date(ahora.getTime() - 86_400_000), zona).slice(0, 10).split("-").map(Number);
  const desfasaje = desfasajeDeZona(ahora, zona);
  const signo = desfasaje.startsWith("-") ? -1 : 1;
  const [hh, mm] = desfasaje.slice(1).split(":").map(Number);
  const minutos = signo * ((hh ?? 0) * 60 + (mm ?? 0));
  return {
    gclid: "TEST_CONFIGURACION_GUDLIME",
    nombre: nombreConversion,
    ocurrioAt: new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0) - minutos * 60_000),
    valorCentavos: 10_000_000,
    moneda: "ARS",
    orderId: "TEST-CONFIG-1",
  };
}

/** El Order ID de una etapa: el código del lead y la etapa. Google deduplica con esto. */
export function orderIdDe(ref: string, etapa: string): string {
  return `${ref}-${SUFIJO_ORDER_ID[etapa] ?? etapa.toUpperCase()}`;
}

/** Sufijo fijo del Order ID por etapa: AZ-XXXXXX-CONF, AZ-XXXXXX-ASIS. */
const SUFIJO_ORDER_ID: Record<string, string> = {
  recibido: "REC",
  conoce_informacion: "INFO",
  visito: "PRE",
  reservo: "CONF",
  compro: "ASIS",
};

/**
 * La etapa y todas las anteriores del embudo, en orden. Un lead que llega a
 * una etapa salteando otras (por ejemplo, Asiste sin haber pasado por
 * Confirmado) cuenta también las anteriores, con la misma hora.
 */
export function etapasHasta(etapa: EstadoOportunidad): EstadoOportunidad[] {
  const i = ETAPAS_GOOGLE.indexOf(etapa);
  return i < 0 ? [] : ETAPAS_GOOGLE.slice(0, i + 1);
}

/** Google Ads no acepta conversiones de clics de más de 90 días. */
export const VIGENCIA_CLIC_DIAS = 90;
