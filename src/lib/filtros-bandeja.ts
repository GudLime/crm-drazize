/**
 * 052 — El filtro «Por vencer» de la bandeja y el aviso «Vence en…» de la
 * fila. Puros, para probarlos sin navegador. («Sin responder» se quitó en la
 * enmienda del 2026-10-23.)
 */

/** Margen para contestar antes de que cierre la ventana del canal. */
export const POR_VENCER_MS = 2 * 3_600_000;

type ConVentana = { windowOpen: boolean; windowRemainingMs: number };

/** La ventana sigue abierta pero le quedan 2 h o menos. */
export function porVencer(c: ConVentana): boolean {
  return c.windowOpen && c.windowRemainingMs > 0 && c.windowRemainingMs <= POR_VENCER_MS;
}

/** «Vence en 1 h 20 min» / «Vence en 45 min» / «Vence en menos de 1 min». */
export function etiquetaVence(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "Vence en menos de 1 min";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `Vence en ${m} min`;
  return m === 0 ? `Vence en ${h} h` : `Vence en ${h} h ${m} min`;
}

/** v11 — Lo que espera la IA antes de que un mensaje sin respuesta cuente como «necesita respuesta». */
export const ESPERA_IA_MS = 3 * 60_000;

type ConUltimos = {
  aiEnabled: boolean;
  handoffAt: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string | null;
};

/**
 * v11 — El último mensaje es del paciente y nadie lo va a contestar solo: la
 * IA lo derivó, está apagada en ese chat o ya pasaron unos minutos.
 */
export function necesitaRespuesta(c: ConUltimos, ahora = Date.now()): boolean {
  if (!c.lastInboundAt) return false;
  const entrada = new Date(c.lastInboundAt).getTime();
  const ultimo = c.lastMessageAt ? new Date(c.lastMessageAt).getTime() : entrada;
  if (entrada < ultimo) return false;
  return Boolean(c.handoffAt) || !c.aiEnabled || ahora - entrada >= ESPERA_IA_MS;
}

/**
 * Los motivos de derivación en los que la IA venía conversando y le pasó el
 * chat a una persona. `manual_reply` no: es la secretaría que contestó desde
 * el teléfono (la IA se pausa, pero no derivó nada).
 */
const DERIVA_LA_IA = new Set(["modelo", "cliente", "hostilidad", "error"]);

export function derivoLaIa(c: { handoffAt: string | null; handoffReason?: string | null }): boolean {
  return Boolean(c.handoffAt) && DERIVA_LA_IA.has(c.handoffReason ?? "");
}
