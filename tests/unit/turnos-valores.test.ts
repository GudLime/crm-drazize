import { describe, expect, it } from "vitest";
import { finDelMesSiguiente, honorarioCon, horizonte, textoDeTurnosParaAgente } from "@/lib/turnos";

describe("v11 — valores por profesional y horizonte de mes siguiente", () => {
  it("usa el valor propio del profesional y si no, el del tipo", () => {
    const tipo = { honorarioCentavos: 10_000_000, honorarios: { pro_j: 12_000_000 } };
    expect(honorarioCon(tipo, "pro_j")).toBe(12_000_000);
    expect(honorarioCon(tipo, "pro_l")).toBe(10_000_000);
    expect(honorarioCon({ honorarioCentavos: null }, "pro_l")).toBeNull();
  });

  it("el fin del mes siguiente cruza el año", () => {
    expect(finDelMesSiguiente("2026-12-07")).toBe("2027-01-31");
    expect(finDelMesSiguiente("2027-01-31")).toBe("2027-02-28");
  });

  it("el horizonte corta en el fin del mes siguiente", () => {
    const ahora = new Date("2026-12-07T15:00:00Z");
    expect(horizonte(ahora, "America/Argentina/Buenos_Aires", 90, true).hasta).toBe("2027-01-31");
    expect(horizonte(ahora, "America/Argentina/Buenos_Aires", 10, true).hasta).toBe("2026-12-17");
    expect(horizonte(ahora, "America/Argentina/Buenos_Aires", 90).hasta).toBe("2027-03-07");
  });

  it("el agente lee el valor con cada profesional y la regla del mes", () => {
    const vacio = { lunes: [] } as never;
    const texto = textoDeTurnosParaAgente({
      nombre: "Azize",
      ajustes: {
        direccion: null,
        comoLlegar: null,
        coberturas: null,
        edades: null,
        politicaCancelacion: null,
        anticipacionDias: 60,
        avisoMinutos: 60,
        hastaMesSiguiente: true,
      },
      profesionales: [
        { id: "pro_j", nombre: "Dr. Jorge Azize", especialidad: null, horario: vacio, activo: true },
        { id: "pro_l", nombre: "Dr. Leandro Azize", especialidad: null, horario: vacio, activo: true },
      ],
      tipos: [
        {
          nombre: "Primera consulta",
          duracionMinutos: 30,
          honorarioCentavos: null,
          profesionales: [],
          honorarios: { pro_j: 12_000_000, pro_l: 10_000_000 },
        },
      ],
    });
    expect(texto).toMatch(/Valor de Primera consulta en el consultorio: .*120\.000 con Dr\. Jorge Azize y .*100\.000 con Dr\. Leandro Azize\./);
    expect(texto).toContain("solo para este mes y el siguiente");
  });
});
