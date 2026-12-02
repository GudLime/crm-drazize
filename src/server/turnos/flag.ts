/**
 * 072 — Si esta instancia da turnos de consultorio o no.
 *
 * Mismo patrón que la agenda y las reservas (015, 071, ADR-001): el código
 * viaja siempre en main y una variable de despliegue decide si existe. Sin
 * `TURNOS`, ni la pantalla de Turnos, ni Ajustes → Turnos, ni sus rutas (404).
 * La migración 0075 se aplica igual: las tablas vacías son inertes.
 *
 * Los mismos valores que `parseAgendaFlag`, pero leídos acá: así esta bandera
 * no depende del módulo de la agenda (ni de cómo lo reemplace una prueba).
 * Se lee de `process.env` directo, no por `getEnv()`: preguntar si una
 * superficie existe no puede depender de que TODO el entorno valide.
 */
const ENCENDIDO = new Set(["on", "true", "1", "yes", "si", "sí"]);

export function turnosEnabled(): boolean {
  return ENCENDIDO.has((process.env.TURNOS ?? "").trim().toLowerCase());
}

/** 404 y no 403: si la instancia no da turnos, el endpoint no existe. */
export function turnosDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}
