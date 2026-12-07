/**
 * v9 — Qué dato del CRM va en cada variable de una plantilla de WhatsApp.
 *
 * El mapeo es una lista, una entrada por variable en orden ({{1}}, {{2}}…):
 * el id de un campo (`nombre`, `edificio`…), `texto:<fijo>` o vacío. Los
 * valores se precargan en el chat y en las tareas de WhatsApp, y siempre se
 * pueden editar antes de enviar.
 *
 * v10 — Hay un mapeo GLOBAL por número (vale para todas las plantillas) y
 * cada plantilla puede cambiar un número. En la plantilla, vacío = «como el
 * global» y `manual` = «a mano» aunque el global diga otra cosa.
 *
 * PURO: sin BD. Se prueba solo (tests/unit/plantilla-mapeo.test.ts).
 */

export const CAMPOS_MAPEO = [
  { id: "nombre", etiqueta: "Nombre del contacto", ejemplo: "Lucía" },
  { id: "edificio", etiqueta: "Edificio", ejemplo: "Lavalle" },
  { id: "ambientes", etiqueta: "Ambientes", ejemplo: "departamentos de 2 ambientes" },
  { id: "vendedor", etiqueta: "Vendedor", ejemplo: "Sebastián" },
  { id: "fecha_visita", etiqueta: "Fecha y hora de la visita", ejemplo: "13/11 a las 11:00" },
  { id: "dia_visita", etiqueta: "Día de la visita", ejemplo: "13/11" },
  { id: "hora_visita", etiqueta: "Hora de la visita", ejemplo: "11:00" },
  { id: "unidad", etiqueta: "Unidad", ejemplo: "3B" },
] as const;

export type CampoMapeo = (typeof CAMPOS_MAPEO)[number]["id"];
export type DatosPlantilla = Partial<Record<CampoMapeo, string | null>>;

const IDS = new Set<string>(CAMPOS_MAPEO.map((c) => c.id));
export const PREFIJO_TEXTO = "texto:";
/** v10 — En una plantilla: «a mano», aunque el global diga otra cosa. */
export const ENTRADA_MANUAL = "manual";
/** Hasta cuántos números se definen en el global. */
export const MAX_VARIABLES = 10;

/** Una entrada válida: vacía, un campo conocido o un texto fijo. */
export function entradaValida(e: string): boolean {
  return e === "" || e === ENTRADA_MANUAL || IDS.has(e) || (e.startsWith(PREFIJO_TEXTO) && e.length <= 200 + PREFIJO_TEXTO.length);
}

/** «departamentos de 2 ambientes», «departamentos de 2 y 3 ambientes», «monoambientes». */
export function textoAmbientes(ambientes: readonly number[]): string | null {
  const ns = [...new Set(ambientes)].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (ns.length === 0) return null;
  if (ns.length === 1 && ns[0] === 1) return "monoambientes";
  const lista = ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(", ")} y ${ns[ns.length - 1]}`;
  return `departamentos de ${lista} ambientes`;
}

/** El valor de una entrada para este contacto ("" si no hay dato). */
export function valorDeEntrada(entrada: string | undefined, datos: DatosPlantilla): string {
  if (!entrada) return "";
  if (entrada.startsWith(PREFIJO_TEXTO)) return entrada.slice(PREFIJO_TEXTO.length);
  if (IDS.has(entrada)) return datos[entrada as CampoMapeo]?.trim() ?? "";
  return "";
}

/**
 * v10 — Lo que vale cada número en una plantilla: lo suyo si lo cambió, si
 * no el global. `manual` queda vacío (a mano).
 */
export function mapeoEfectivo(global: readonly string[] | undefined, propio: readonly string[] | undefined, n: number): string[] {
  return Array.from({ length: n }, (_, i) => {
    const p = propio?.[i] ?? "";
    if (p === ENTRADA_MANUAL) return "";
    return p || global?.[i] || "";
  });
}

/** Los `n` valores de una plantilla, en orden. */
export function valoresDeMapeo(mapeo: readonly string[] | undefined, n: number, datos: DatosPlantilla): string[] {
  return Array.from({ length: n }, (_, i) => valorDeEntrada(mapeo?.[i], datos));
}

/** Para mostrar en Configuración: «Nombre del contacto», «Texto fijo: …». */
export function etiquetaEntrada(entrada: string | undefined): string {
  if (!entrada || entrada === ENTRADA_MANUAL) return "A mano";
  if (entrada.startsWith(PREFIJO_TEXTO)) return `Texto fijo: ${entrada.slice(PREFIJO_TEXTO.length)}`;
  return CAMPOS_MAPEO.find((c) => c.id === entrada)?.etiqueta ?? "A mano";
}
