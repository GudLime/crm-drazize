import { describe, expect, it } from "vitest";
import { avisoDeTurnoPedido, turnoDelAviso } from "@/lib/turno-pedido";
import { textoConPlantilla } from "@/lib/plantillas-agente";

/** v11 — El aviso fijo de Nea al reservar, cambiado por el del cliente. */
describe("turno pedido", () => {
  it("reconoce el aviso fijo de Nea y saca el día y la hora", () => {
    expect(turnoDelAviso("Listo, tu cita quedó confirmada para jueves 10 de diciembre, 12:00.")).toBe("jueves 10 de diciembre, 12:00");
    expect(turnoDelAviso("Listo, tu cita quedó confirmada para jueves 10 de diciembre, 12:00 con el Dr. Leandro Azize.")).toBe(
      "jueves 10 de diciembre, 12:00 con el Dr. Leandro Azize"
    );
    expect(turnoDelAviso("Listo, tu cita quedó confirmada para viernes 11, 08:00.\n\nEnlace de la reunión: x")).toBe("viernes 11, 08:00");
    expect(turnoDelAviso("Le dejamos pedido el turno")).toBeNull();
    expect(turnoDelAviso("¿Le confirmo el turno del jueves?")).toBeNull();
  });

  it("arma el aviso del cliente", () => {
    expect(
      avisoDeTurnoPedido("Perfecto, le dejamos pedido el turno para el {turno}. La secretaría se lo confirma por este medio.", "jueves 10, 12:00")
    ).toBe("Perfecto, le dejamos pedido el turno para el jueves 10, 12:00. La secretaría se lo confirma por este medio.");
  });
});

describe("plantilla que el agente ya escribió", () => {
  it("no repite el texto de la plantilla", () => {
    const dir = "Estamos en Av. Santa Fe 1179, 3° A, Recoleta. Timbre 3A.";
    expect(textoConPlantilla(`${dir}\n\n¿Le sirve así?`, dir)).toBe(`${dir}\n\n¿Le sirve así?`);
    expect(textoConPlantilla("¿Le sirve así?", dir)).toBe(`¿Le sirve así?\n\n${dir}`);
    expect(textoConPlantilla("", dir)).toBe(dir);
  });
});
