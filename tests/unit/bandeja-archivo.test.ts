import { describe, expect, it } from "vitest";
import { aOportunidadDeLista } from "@/lib/bandeja-archivo";

describe("v8 — pestaña «Cerrados» de la Bandeja", () => {
  it("una oportunidad abierta no se archiva", () => {
    expect(aOportunidadDeLista({ estado: "en_charlas", origen: "Zonaprop", cerradaAt: null }, null)).toEqual({
      estado: "en_charlas",
      origen: "Zonaprop",
      archivada: false,
    });
  });

  it("cerrada y sin mensajes del cliente después: archivada", () => {
    const o = { estado: "perdido", origen: null, cerradaAt: Date.parse("2026-12-01T15:00:00Z") };
    expect(aOportunidadDeLista(o, new Date("2026-12-01T14:00:00Z"))?.archivada).toBe(true);
    expect(aOportunidadDeLista(o, null)?.archivada).toBe(true);
  });

  it("si el cliente vuelve a escribir después del cierre, vuelve a Abiertos", () => {
    const o = { estado: "perdido", origen: null, cerradaAt: "2026-12-01T15:00:00.000Z" };
    expect(aOportunidadDeLista(o, new Date("2026-12-01T16:00:00Z"))?.archivada).toBe(false);
  });

  it("sin oportunidad, nada", () => {
    expect(aOportunidadDeLista(null, null)).toBeNull();
  });
});
