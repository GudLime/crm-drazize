import { addDaysISO, dayIsoInTz, zonedWallClockToUtc } from "@/lib/time/slots";

/**
 * El horario de los seguimientos de la IA. El cerebro manda un empujón a las
 * horas de que el cliente se calló, sea la hora que sea: a quien escribió a
 * las 21 le llegaba a la 1 de la mañana. Con `agente.seguimiento` en el
 * archivo del cliente, el que cae fuera del horario espera a que abra.
 */
export type HorarioSeguimiento = {
  /** Hora de pared, "09:00". */
  desde: string;
  hasta: string;
  /** Lo que sale si el texto guardado quedó viejo (decía «mañana», «hoy»…). */
  mensaje: string;
  zona: string;
};

/**
 * ¿El mensaje es un seguimiento? Lo es si nadie lo estaba esperando: lo último
 * del chat no es del cliente y hace al menos una hora que no escribe. Una
 * respuesta sale siempre, a cualquier hora.
 */
export function esSeguimiento(
  conv: { lastInboundAt: Date | null; lastMessageAt: Date | null },
  ahora: Date
): boolean {
  if (!conv.lastInboundAt || !conv.lastMessageAt) return false;
  return (
    conv.lastMessageAt.getTime() > conv.lastInboundAt.getTime() &&
    ahora.getTime() - conv.lastInboundAt.getTime() >= 60 * 60_000
  );
}

/** Cuándo puede salir: null = ya; si no, la próxima apertura del horario. */
export function proximaApertura(h: HorarioSeguimiento, ahora: Date): Date | null {
  const hoy = dayIsoInTz(ahora, h.zona);
  const abre = zonedWallClockToUtc(hoy, h.desde, h.zona);
  const cierra = zonedWallClockToUtc(hoy, h.hasta, h.zona);
  if (!abre || !cierra) return null;
  if (ahora < abre) return abre;
  if (ahora < cierra) return null;
  return zonedWallClockToUtc(addDaysISO(hoy, 1), h.desde, h.zona);
}

const RELATIVO = /(?<!\p{L})(hoy|ayer|anoche|(?<!la )mañana|buenas (?:noches|tardes)|esta (?:noche|tarde|mañana))(?!\p{L})/iu;

/**
 * El texto se escribió a la noche y sale a la mañana. Si habla en relativo
 * («mañana a las 8:30») o nombra el día en que va a salir, ya no es cierto:
 * va el mensaje general.
 */
export function textoAlEnviar(texto: string, h: HorarioSeguimiento, ahora: Date): string {
  const partes = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-AR", { timeZone: h.zona, ...o }).format(ahora);
  const diaDeSemana = partes({ weekday: "long" });
  const fecha = `${partes({ day: "numeric" })} de ${partes({ month: "long" })}`;
  const t = texto.toLowerCase();
  const nombraElDia = new RegExp(`(?<![\\p{L}\\d])(${diaDeSemana}|${fecha})(?!\\p{L})`, "iu").test(t);
  return RELATIVO.test(t) || nombraElDia ? h.mensaje : texto;
}
