import { describe, expect, it } from "vitest";
import { esSeguimiento, proximaApertura, textoAlEnviar, type HorarioSeguimiento } from "@/lib/seguimiento";

const H: HorarioSeguimiento = { desde: "09:00", hasta: "20:00", mensaje: "GENERAL", zona: "America/Argentina/Buenos_Aires" };
const ar = (s: string) => new Date(`${s}:00-03:00`);

describe("seguimientos de la IA en horario", () => {
  it("a la 00:54 espera a las 9 de ese día; a las 21, a las 9 del siguiente", () => {
    expect(proximaApertura(H, ar("2026-12-28T00:54"))).toEqual(ar("2026-12-28T09:00"));
    expect(proximaApertura(H, ar("2026-12-27T21:00"))).toEqual(ar("2026-12-28T09:00"));
    expect(proximaApertura(H, ar("2026-12-28T20:00"))).toEqual(ar("2026-12-29T09:00"));
  });
  it("dentro del horario sale ya", () => {
    expect(proximaApertura(H, ar("2026-12-28T09:00"))).toBeNull();
    expect(proximaApertura(H, ar("2026-12-28T19:59"))).toBeNull();
  });
  it("una respuesta al cliente no es un seguimiento, aunque sea de madrugada", () => {
    const t = ar("2026-12-28T00:54");
    expect(esSeguimiento({ lastInboundAt: ar("2026-12-28T00:53"), lastMessageAt: ar("2026-12-28T00:53") }, t)).toBe(false);
    // El segundo mensaje de una misma respuesta tampoco.
    expect(esSeguimiento({ lastInboundAt: ar("2026-12-28T00:52"), lastMessageAt: ar("2026-12-28T00:53") }, t)).toBe(false);
    // Una respuesta que se demoró: lo último sigue siendo del cliente.
    expect(esSeguimiento({ lastInboundAt: ar("2026-12-27T22:00"), lastMessageAt: ar("2026-12-27T22:00") }, t)).toBe(false);
    expect(esSeguimiento({ lastInboundAt: ar("2026-12-27T20:54"), lastMessageAt: ar("2026-12-27T20:54") }, t)).toBe(false);
    expect(esSeguimiento({ lastInboundAt: ar("2026-12-27T20:53"), lastMessageAt: ar("2026-12-27T20:54") }, t)).toBe(true);
  });
  it("el texto sale igual si a la mañana sigue siendo cierto", () => {
    const lunes = ar("2026-12-28T09:00");
    const bueno = "Cuando guste retomamos: quedaron disponibles los horarios del miércoles 20 de enero por la tarde.";
    expect(textoAlEnviar(bueno, H, lunes)).toBe(bueno);
    expect(textoAlEnviar("Hay lugar el jueves por la mañana.", H, lunes)).toBe("Hay lugar el jueves por la mañana.");
    for (const viejo of ["¿Le sirve mañana a las 8:30?", "Hoy quedan horarios.", "¡Buenas noches!", "El lunes a las 8 hay lugar.", "Queda el 28 de diciembre a las 8."])
      expect(textoAlEnviar(viejo, H, lunes)).toBe("GENERAL");
    expect(textoAlEnviar("Queda el 28 de diciembre.", H, ar("2026-12-29T09:00"))).toBe("Queda el 28 de diciembre.");
  });
});
