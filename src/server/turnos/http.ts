import { apiError } from "@/lib/api";
import { TurnoError } from "@/server/turnos/servicio";
import { turnosDisabledResponse, turnosEnabled } from "@/server/turnos/flag";

/**
 * 072 — Envoltura de las rutas de turnos: 404 si la instancia no da turnos, y
 * los `TurnoError` como respuesta con su código.
 */
export async function conTurnos(fn: () => Promise<Response>): Promise<Response> {
  if (!turnosEnabled()) return turnosDisabledResponse();
  try {
    return await fn();
  } catch (err) {
    if (err instanceof TurnoError) return apiError(err.status, err.code, err.message);
    throw err;
  }
}
