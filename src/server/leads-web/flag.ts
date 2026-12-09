/**
 * 073 — Si esta instancia recibe leads de la web y publica conversiones para
 * Google Ads. Mismo patrón que Turnos (ADR-001): el código viaja siempre y una
 * variable de despliegue decide si existe. Sin `LEADS_WEB`, todo da 404 y la
 * ingesta no busca nada.
 */
const ENCENDIDO = new Set(["on", "true", "1", "yes", "si", "sí"]);

export function leadsWebEnabled(): boolean {
  return ENCENDIDO.has((process.env.LEADS_WEB ?? "").trim().toLowerCase());
}

export function leadsWebDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}
