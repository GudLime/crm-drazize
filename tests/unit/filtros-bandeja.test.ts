import { describe, expect, it } from "vitest";
import { derivoLaIa, esCierre, etiquetaVence, necesitaRespuesta, POR_VENCER_MS, porVencer } from "@/lib/filtros-bandeja";

/** 052 — El filtro «Por vencer» y el aviso «Vence en…» de la fila. */

const H = 3_600_000;
const c = (windowOpen: boolean, windowRemainingMs: number) => ({ windowOpen, windowRemainingMs });

describe("por vencer", () => {
  it("ventana abierta con 2 h o menos", () => {
    expect(porVencer(c(true, 90 * 60_000))).toBe(true);
    expect(porVencer(c(true, POR_VENCER_MS))).toBe(true);
    expect(porVencer(c(true, POR_VENCER_MS + 1))).toBe(false);
    expect(porVencer(c(true, 23 * H))).toBe(false);
  });

  it("una ventana ya cerrada no está «por vencer»", () => {
    expect(porVencer(c(false, 0))).toBe(false);
    expect(porVencer(c(true, 0))).toBe(false);
  });
});

describe("el chip «Vence en…»", () => {
  it("horas y minutos, sin ceros de más", () => {
    expect(etiquetaVence(80 * 60_000)).toBe("Vence en 1 h 20 min");
    expect(etiquetaVence(2 * H)).toBe("Vence en 2 h");
    expect(etiquetaVence(45 * 60_000 + 30_000)).toBe("Vence en 45 min");
    expect(etiquetaVence(20_000)).toBe("Vence en menos de 1 min");
  });
});

describe("derivoLaIa", () => {
  const at = "2026-12-11T12:00:00.000Z";
  it("solo cuando la IA venía conversando y pasó el chat", () => {
    expect(derivoLaIa({ handoffAt: at, handoffReason: "modelo" })).toBe(true);
    expect(derivoLaIa({ handoffAt: at, handoffReason: "cliente" })).toBe(true);
    expect(derivoLaIa({ handoffAt: at, handoffReason: "manual_reply" })).toBe(false);
    expect(derivoLaIa({ handoffAt: null, handoffReason: "modelo" })).toBe(false);
    expect(derivoLaIa({ handoffAt: at, handoffReason: null })).toBe(false);
  });
});

describe("esCierre", () => {
  it("un gracias, un ok o un emoji cierran la charla", () => {
    for (const t of ["Gracias", "Muchas gracias!!", "ok", "Dale, gracias", "Perfecto, saludos", "👍", "🙏🙏", "Igualmente", "Gracias, que tenga buena tarde", "Listo, ahí estaré", "Buenísimo, gracias doctor"]) {
      expect(esCierre(t), t).toBe(true);
    }
  });
  it("una pregunta, un saludo o un pedido no", () => {
    for (const t of ["Hola", "Buenas tardes", "Queda confirmado?", "Gracias, ¿necesito llevar estudios?", "Necesito cambiar el turno", "gracias pero no puedo ir el lunes", "", null]) {
      expect(esCierre(t), String(t)).toBe(false);
    }
  });
  it("un cierre después de la respuesta no cuenta como sin responder", () => {
    const base = { aiEnabled: false, handoffAt: null, lastInboundAt: "2026-12-15T18:23:00Z", lastMessageAt: "2026-12-15T18:23:00Z" };
    expect(necesitaRespuesta({ ...base, preview: "Gracias" })).toBe(false);
    expect(necesitaRespuesta({ ...base, preview: "Queda confirmado?" })).toBe(true);
  });
});
