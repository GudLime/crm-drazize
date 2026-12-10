/**
 * v11 — El «Listo, tu cita quedó confirmada para …» que Nea manda fijo cuando
 * reserva (no lo escribe el modelo: lo pisa `finalize_reply`). En un
 * consultorio con Preagenda el turno NO está confirmado: lo confirma la
 * secretaría. El CRM reconoce ese aviso y manda el texto del cliente.
 *
 * PURO: se prueba solo (tests/unit/turno-pedido.test.ts).
 */
const AVISO_DE_NEA = /^\s*Listo, tu cita qued[óo] confirmada para (.+?)\.\s*(?:\n|$)/u;

/** El día y la hora del aviso de Nea, o null si el texto es otro. */
export function turnoDelAviso(texto: string): string | null {
  const m = texto.match(AVISO_DE_NEA);
  return m ? m[1]!.trim() : null;
}

/** El aviso del cliente con el turno adentro ({turno}). */
export function avisoDeTurnoPedido(plantilla: string, turno: string): string {
  return plantilla.replace(/\{turno\}/g, turno).trim();
}
