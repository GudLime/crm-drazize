import { describe, expect, it } from "vitest";
import { tocar, personasACargo } from "@/lib/responsables-multiples";
import { mapeoEfectivo } from "@/lib/plantilla-mapeo";
import { cumpleFiltros, type FilaFiltrable } from "@/lib/vistas";

describe("v10 — responsables: principal y secundarios", () => {
  const nadie = { principal: null, secundarios: [] };

  it("el primero que se elige queda de principal; los demás, secundarios", () => {
    const a = tocar(nadie, "seba", false);
    expect(a).toEqual({ principal: "seba", secundarios: [] });
    const b = tocar(a, "gloria", false);
    expect(b).toEqual({ principal: "seba", secundarios: ["gloria"] });
  });

  it("Cmd/Ctrl + clic marca el principal y el anterior pasa a secundario", () => {
    const r = tocar({ principal: "seba", secundarios: ["gloria"] }, "gloria", true);
    expect(r).toEqual({ principal: "gloria", secundarios: ["seba"] });
  });

  it("quitar al principal sube al primer secundario", () => {
    const r = tocar({ principal: "seba", secundarios: ["gloria", "ana"] }, "seba", false);
    expect(r).toEqual({ principal: "gloria", secundarios: ["ana"] });
  });

  it("el agente no se combina con personas", () => {
    const r = tocar({ principal: "seba", secundarios: ["gloria"] }, "ia", false);
    expect(r).toEqual({ principal: "ia", secundarios: [] });
    expect(personasACargo(r)).toEqual([]);
    expect(tocar(r, "seba", false)).toEqual({ principal: "seba", secundarios: [] });
  });
});

describe("v10 — variables globales de las plantillas", () => {
  it("cada número toma lo de la plantilla o, si no lo cambió, el global", () => {
    const global = ["nombre", "edificio", "hora_visita"];
    expect(mapeoEfectivo(global, [], 3)).toEqual(["nombre", "edificio", "hora_visita"]);
    expect(mapeoEfectivo(global, ["", "ambientes", "edificio"], 3)).toEqual(["nombre", "ambientes", "edificio"]);
    expect(mapeoEfectivo(global, ["manual"], 2)).toEqual(["", "edificio"]);
    expect(mapeoEfectivo([], [], 2)).toEqual(["", ""]);
  });
});

describe("v10 — filtros de las vistas", () => {
  const base: FilaFiltrable = {
    estado: "recibido",
    origen: null,
    edificioId: null,
    edificios: [],
    unidades: [],
    paraCerrar: false,
    responsableId: "seba",
    secundarioIds: ["gloria"],
    tipo: "alquiler",
  };

  it("una secundaria también la ve en «mis oportunidades»", () => {
    expect(cumpleFiltros(base, { responsables: ["yo"] }, "gloria")).toBe(true);
    expect(cumpleFiltros(base, { responsables: ["gloria"] }, "seba")).toBe(true);
    expect(cumpleFiltros(base, { responsables: ["yo"] }, "ana")).toBe(false);
  });

  it("filtra por venta, alquiler o inmobiliaria", () => {
    expect(cumpleFiltros(base, { tipos: ["alquiler"] }, null)).toBe(true);
    expect(cumpleFiltros(base, { tipos: ["venta"] }, null)).toBe(false);
    expect(cumpleFiltros({ ...base, tipo: null }, { tipos: ["sin"] }, null)).toBe(true);
  });
});
