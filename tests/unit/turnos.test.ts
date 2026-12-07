import { describe, expect, it } from "vitest";
import {
  conInstruccionesTurnos,
  daElTipo,
  etiquetaConProfesional,
  honorarioEnTexto,
  horarioEnFrase,
  iniciosDelDia,
  iniciosLibres,
  normalizarHorario,
  normalizarNombre,
  nombreParaTurno,
  problemasDeHorario,
  profesionalDeFicha,
  repartir,
  textoDeTurnosParaAgente,
  tipoAUsar,
  tipoDeFicha,
} from "@/lib/turnos";

const ZONA = "America/Argentina/Buenos_Aires";
/** Hora de Buenos Aires (UTC-3) a ISO UTC. */
const ba = (fecha: string, hora: string) => {
  const [h, m] = hora.split(":").map(Number);
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCHours(h! + 3, m!);
  return d.toISOString();
};
// 2026-12-07 es lunes; 2026-12-09, miércoles.
const LUNES = "2026-12-07";
const MIERCOLES = "2026-12-09";
const HORARIO_AZIZE = {
  mon: [{ start: "08:00", end: "15:00" }],
  tue: [{ start: "08:00", end: "15:00" }],
  wed: [{ start: "13:00", end: "18:45" }],
  thu: [{ start: "08:00", end: "15:00" }],
  fri: [{ start: "08:00", end: "15:00" }],
};

describe("horario semanal (072)", () => {
  it("deja solo franjas válidas, en orden y sin pisarse", () => {
    expect(
      normalizarHorario({
        mon: [
          { start: "14:00", end: "18:00" },
          { start: "08:00", end: "12:00" },
          { start: "11:00", end: "13:00" },
          { start: "20:00", end: "19:00" },
        ],
        tue: "no",
        xyz: [{ start: "08:00", end: "10:00" }],
      })
    ).toEqual({
      mon: [
        { start: "08:00", end: "12:00" },
        { start: "14:00", end: "18:00" },
      ],
    });
  });

  it("avisa los problemas en vez de callarlos", () => {
    expect(problemasDeHorario({ mon: [{ start: "10:00", end: "09:00" }] })[0]).toMatch(/Lunes/);
    expect(problemasDeHorario({ tue: [{ start: "08:00", end: "12:00" }, { start: "11:00", end: "13:00" }] })).toEqual([
      "Martes: dos franjas se pisan",
    ]);
    expect(problemasDeHorario(HORARIO_AZIZE)).toEqual([]);
  });

  it("lo dice en una frase, agrupando días iguales", () => {
    expect(horarioEnFrase(HORARIO_AZIZE)).toBe("lunes, martes, jueves y viernes de 8 a 15; miércoles de 13 a 18:45");
    expect(horarioEnFrase({ mon: [{ start: "09:00", end: "12:00" }, { start: "16:00", end: "19:30" }] })).toBe(
      "lunes de 9 a 12 y de 16 a 19:30"
    );
    expect(horarioEnFrase({})).toBeNull();
  });
});

describe("inicios de un turno (072)", () => {
  it("cada paso desde el comienzo de la franja, solo si el turno entero entra", () => {
    const inicios = iniciosDelDia({ fecha: MIERCOLES, horario: HORARIO_AZIZE, zona: ZONA, pasoMinutos: 15, duracionMinutos: 40 });
    expect(inicios[0]).toBe(ba(MIERCOLES, "13:00"));
    expect(inicios[1]).toBe(ba(MIERCOLES, "13:15"));
    // 18:00 + 40 = 18:40 entra; 18:15 + 40 = 18:55 no.
    expect(inicios.at(-1)).toBe(ba(MIERCOLES, "18:00"));
  });

  it("un día sin franjas no tiene inicios", () => {
    expect(iniciosDelDia({ fecha: "2026-12-12", horario: HORARIO_AZIZE, zona: ZONA, pasoMinutos: 15, duracionMinutos: 20 })).toEqual([]);
  });

  it("saca lo que no llega al aviso mínimo y lo que pisa un turno o un bloqueo", () => {
    const libres = iniciosLibres({
      desdeFecha: LUNES,
      hastaFecha: LUNES,
      horario: HORARIO_AZIZE,
      zona: ZONA,
      pasoMinutos: 30,
      duracionMinutos: 30,
      // El lunes a las 8:30 con 2 horas de aviso: nada antes de las 10:30.
      ahora: new Date(ba(LUNES, "08:30")),
      avisoMinutos: 120,
      ocupados: [
        { desde: ba(LUNES, "11:00"), hasta: ba(LUNES, "11:40") }, // un turno de 40 min
        { desde: ba(LUNES, "13:00"), hasta: ba(LUNES, "15:00") }, // un bloqueo
      ],
    });
    expect(libres).toEqual([ba(LUNES, "10:30"), ba(LUNES, "12:00"), ba(LUNES, "12:30")]);
  });

  it("un turno largo no entra en un hueco corto entre dos ocupados", () => {
    const libres = iniciosLibres({
      desdeFecha: LUNES,
      hastaFecha: LUNES,
      horario: { mon: [{ start: "08:00", end: "11:00" }] },
      zona: ZONA,
      pasoMinutos: 15,
      duracionMinutos: 40,
      ahora: new Date(ba(LUNES, "00:00")),
      avisoMinutos: 0,
      ocupados: [
        { desde: ba(LUNES, "08:00"), hasta: ba(LUNES, "08:30") },
        { desde: ba(LUNES, "09:00"), hasta: ba(LUNES, "09:20") },
      ],
    });
    // Entre 8:30 y 9:00 entran 30 minutos: no alcanza para 40. Desde 9:30, sí
    // (9:15 todavía pisa al de las 9:00), hasta 10:15 (termina 10:55).
    expect(libres).toEqual([ba(LUNES, "09:30"), ba(LUNES, "09:45"), ba(LUNES, "10:00"), ba(LUNES, "10:15")]);
  });

  it("bordes: terminar justo cuando empieza otro no lo pisa", () => {
    const libres = iniciosLibres({
      desdeFecha: LUNES,
      hastaFecha: LUNES,
      horario: { mon: [{ start: "08:00", end: "09:00" }] },
      zona: ZONA,
      pasoMinutos: 30,
      duracionMinutos: 30,
      ahora: new Date(ba(LUNES, "00:00")),
      avisoMinutos: 0,
      ocupados: [{ desde: ba(LUNES, "08:30"), hasta: ba(LUNES, "09:00") }],
    });
    expect(libres).toEqual([ba(LUNES, "08:00")]);
  });
});

describe("reparto entre profesionales (072)", () => {
  it("un instante, un profesional: el de menos turnos ese día y después el orden", () => {
    const a = ba(LUNES, "10:00");
    const b = ba(LUNES, "10:30");
    const c = ba(LUNES, "11:00");
    const carga: Record<string, number> = { p1: 3, p2: 1 };
    const r = repartir(
      [
        { profesionalId: "p1", orden: 0, inicios: [a, b] },
        { profesionalId: "p2", orden: 1, inicios: [b, c] },
      ],
      (id) => carga[id] ?? 0
    );
    expect(r).toEqual([
      { inicio: a, profesionalId: "p1" },
      { inicio: b, profesionalId: "p2" },
      { inicio: c, profesionalId: "p2" },
    ]);
    const empate = repartir(
      [
        { profesionalId: "p2", orden: 1, inicios: [b] },
        { profesionalId: "p1", orden: 0, inicios: [b] },
      ],
      () => 0
    );
    expect(empate).toEqual([{ inicio: b, profesionalId: "p1" }]);
  });
});

describe("la ficha que escribe el cerebro (072)", () => {
  const profesionales = [
    { id: "p1", nombre: "Dr. Leandro Azize", activo: true, orden: 0 },
    { id: "p2", nombre: "Dr. Leandro José Azize", activo: true, orden: 1 },
    { id: "p3", nombre: "Dra. María Pérez", activo: false, orden: 2 },
  ];

  it("normaliza nombres sin tildes, mayúsculas ni títulos", () => {
    expect(normalizarNombre("Dr. Leandro José Azize")).toBe("leandro jose azize");
    expect(normalizarNombre("  la DOCTORA  pérez ")).toBe("la perez");
  });

  it("encuentra al profesional pedido", () => {
    expect(profesionalDeFicha({ profesional: "dr leandro azize" }, profesionales)).toEqual({ estado: "uno", id: "p1" });
    expect(profesionalDeFicha({ profesional: "José Azize" }, profesionales)).toEqual({ estado: "uno", id: "p2" });
    expect(profesionalDeFicha({ doctor: "Azize" }, profesionales)).toEqual({ estado: "varios", ids: ["p1", "p2"] });
    expect(profesionalDeFicha({ profesional: "con el doctor Leandro José" }, profesionales)).toEqual({ estado: "uno", id: "p2" });
  });

  it("sin dato, «cualquiera» o un inactivo", () => {
    expect(profesionalDeFicha({}, profesionales)).toEqual({ estado: "sin_dato" });
    expect(profesionalDeFicha({ profesional: "cualquiera" }, profesionales)).toEqual({ estado: "sin_dato" });
    expect(profesionalDeFicha({ profesional: "Pérez" }, profesionales)).toEqual({ estado: "desconocido", texto: "Pérez" });
  });

  const tipos = [
    { id: "t1", nombre: "Primera consulta", duracionMinutos: 40, porDefecto: true, profesionales: [] },
    { id: "t2", nombre: "Control", duracionMinutos: 20, porDefecto: false, profesionales: ["p1"] },
  ];

  it("el tipo de consulta, con sinónimos obvios", () => {
    expect(tipoDeFicha({ tipo_consulta: "primera consulta" }, tipos)).toBe("t1");
    expect(tipoDeFicha({ tipo_consulta: "Primera vez" }, tipos)).toBe("t1");
    expect(tipoDeFicha({ tipo: "seguimiento" }, tipos)).toBe("t2");
    expect(tipoDeFicha({ consulta: "CONTROL" }, tipos)).toBe("t2");
    expect(tipoDeFicha({ tipo_consulta: "cirugía" }, tipos)).toBeNull();
    expect(tipoDeFicha({}, tipos)).toBeNull();
  });

  it("sin tipo en la ficha, el por defecto; un tipo sin lista lo dan todos", () => {
    expect(tipoAUsar(tipos, null)?.id).toBe("t1");
    expect(tipoAUsar(tipos, "t2")?.id).toBe("t2");
    expect(daElTipo(tipos[0]!, "p2")).toBe(true);
    expect(daElTipo(tipos[1]!, "p2")).toBe(false);
  });

  it("el nombre para el turno y la etiqueta con el profesional", () => {
    expect(nombreParaTurno({ nombre: "Ana Gómez" }, "Ani")).toBe("Ana Gómez");
    expect(nombreParaTurno({}, "Ani")).toBe("Ani");
    expect(etiquetaConProfesional("lun 7 dic, 10:00", "Dr. Leandro Azize")).toBe("lun 7 dic, 10:00, con Dr. Leandro Azize");
  });
});

describe("lo que lee el agente (072)", () => {
  it("una línea autocontenida por dato; lo vacío no escribe nada", () => {
    const texto = textoDeTurnosParaAgente({
      nombre: "Consultorio Azize",
      ajustes: {
        direccion: "Av. Santa Fe 1179, 3° A, Recoleta",
        comoLlegar: null,
        coberturas: "Solo particular, con factura para reintegro",
        edades: "De 4 a 90 años",
        politicaCancelacion: "  ",
        anticipacionDias: 30,
        avisoMinutos: 120,
      },
      profesionales: [
        { id: "p1", nombre: "Dr. Leandro Azize", especialidad: null, horario: HORARIO_AZIZE, activo: true },
        { id: "p2", nombre: "Dr. Leandro José Azize", especialidad: "Clínica médica", horario: {}, activo: true },
        { id: "p3", nombre: "Dra. Baja", especialidad: null, horario: HORARIO_AZIZE, activo: false },
      ],
      tipos: [
        { nombre: "Primera consulta", duracionMinutos: 40, honorarioCentavos: 2_500_000, profesionales: [] },
        { nombre: "Control", duracionMinutos: 20, honorarioCentavos: null, profesionales: ["p1"] },
      ],
      ausencias: [{ profesional: "Dr. Leandro Azize", desdeFecha: "2026-12-24", hastaFecha: "2026-12-26", motivo: "Fiestas" }],
    });
    const lineas = texto.split("\n");
    expect(lineas[0]).toBe("### Consultorio Consultorio Azize");
    expect(lineas).toContain("Dirección del consultorio: Av. Santa Fe 1179, 3° A, Recoleta");
    expect(lineas).toContain("Profesionales del consultorio: Dr. Leandro Azize y Dr. Leandro José Azize.");
    expect(lineas).toContain(
      "Horario de atención de Dr. Leandro Azize: lunes, martes, jueves y viernes de 8 a 15; miércoles de 13 a 18:45."
    );
    expect(lineas).toContain("Especialidad de Dr. Leandro José Azize: Clínica médica.");
    expect(lineas).toContain("Primera consulta en el consultorio: dura 40 minutos.");
    expect(lineas).toContain("Valor de Primera consulta en el consultorio: $25.000.");
    expect(lineas).toContain("Control en el consultorio: dura 20 minutos y la da Dr. Leandro Azize.");
    expect(lineas).toContain("Coberturas del consultorio: Solo particular, con factura para reintegro");
    expect(lineas.some((l) => l.startsWith("Dr. Leandro Azize no atiende del jueves 24 de diciembre"))).toBe(true);
    expect(texto).not.toContain("Política de cancelación");
    expect(texto).not.toContain("Cómo llegar");
    expect(texto).not.toContain("Dra. Baja");
  });

  it("los honorarios en pesos", () => {
    expect(honorarioEnTexto(2_500_000)).toBe("$25.000");
    expect(honorarioEnTexto(1_234_550)).toBe("$12.345,50");
    expect(honorarioEnTexto(null)).toBeNull();
  });

  it("las reglas del CRM van después de las del negocio", () => {
    expect(conInstruccionesTurnos(null)).toMatch(/^## Turnos/);
    const juntas = conInstruccionesTurnos("Sé amable.");
    expect(juntas.startsWith("Sé amable.\n\n## Turnos")).toBe(true);
    expect(juntas).toContain('clave "tipo_consulta"');
    expect(juntas).toContain('clave "profesional"');
    expect(juntas).toContain("guardia");
  });
});
