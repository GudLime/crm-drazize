import { describe, expect, it } from "vitest";
import {
  esAutomatizacion,
  instanteRelativo,
  PLANTILLAS_DE_FABRICA,
  sugerencias,
  type ContextoSugerencias,
  type Plantilla,
} from "@/lib/sugerencias";
import { entradaValida, textoAmbientes, valoresDeMapeo } from "@/lib/plantilla-mapeo";

const base: Plantilla[] = PLANTILLAS_DE_FABRICA.map((p, i) => ({ ...p, id: `tpl_${i}` }));
const primer = base.find((p) => p.nombre === "Primer contacto por WhatsApp")!;

const ctx: ContextoSugerencias = {
  hoy: "2026-11-20",
  ahora: "2026-11-20T13:00:00Z",
  oportunidad: { estado: "recibido", responsableId: "usr_1", primerContactoAt: null },
  datos: { nombre: "Lucía Gómez", vendedor: "Sebastián Paz", edificio: "Lavalle", unidad: "3B" },
  ultimoEntranteAt: null,
  ultimoSalienteAt: null,
  citas: [],
  plantillasConTareaAbierta: [],
  descartadas: [],
};

describe("v9 — automatizaciones", () => {
  it("«en N minutos/horas» cuenta desde ahora", () => {
    expect(instanteRelativo("en-15m", "2026-11-20T13:00:00Z")).toBe("2026-11-20T13:15:00.000Z");
    expect(instanteRelativo("en-2h", "2026-11-20T13:00:00Z")).toBe("2026-11-20T15:00:00.000Z");
    expect(instanteRelativo("hoy", "2026-11-20T13:00:00Z")).toBeUndefined();
  });

  it("una automatización no se sugiere: se crea sola, a la hora relativa", () => {
    const auto: Plantilla = { ...primer, modo: "automatizacion", vence: "en-15m", nombre: "Saludar a {nombre}" };
    expect(esAutomatizacion(auto)).toBe(true);
    const otras = base.filter((p) => p.id !== primer.id);
    expect(sugerencias([...otras, auto], ctx).some((s) => s.plantillaId === auto.id)).toBe(false);
    const creadas = sugerencias([...otras, auto], ctx, 100, { automaticas: true });
    const s = creadas.find((x) => x.plantillaId === auto.id)!;
    expect(s.titulo).toBe("Saludar a Lucía");
    expect(s.venceAt).toBe("2026-11-20T13:15:00.000Z");
  });
});

describe("v9 — variables de plantillas de WhatsApp", () => {
  it("los ambientes se escriben en castellano", () => {
    expect(textoAmbientes([2])).toBe("departamentos de 2 ambientes");
    expect(textoAmbientes([3, 2])).toBe("departamentos de 2 y 3 ambientes");
    expect(textoAmbientes([1])).toBe("monoambientes");
    expect(textoAmbientes([])).toBeNull();
  });

  it("cada variable toma su dato, un texto fijo o queda para completar", () => {
    const datos = { nombre: "Lucía", edificio: "Lavalle", vendedor: null };
    expect(valoresDeMapeo(["nombre", "texto:WAR", "vendedor", ""], 4, datos)).toEqual(["Lucía", "WAR", "", ""]);
    expect(valoresDeMapeo([], 2, datos)).toEqual(["", ""]);
  });

  it("solo se guardan datos conocidos", () => {
    expect(entradaValida("edificio")).toBe(true);
    expect(entradaValida("texto:hola")).toBe(true);
    expect(entradaValida("")).toBe(true);
    expect(entradaValida("precio")).toBe(false);
  });
});
