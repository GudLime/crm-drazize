import { describe, expect, it } from "vitest";
import {
  celdasDelDia,
  celdasLibres,
  conInstruccionesTurnos,
  duracionCon,
  iniciosDelDia,
  iniciosLibres,
  normalizarGrilla,
  problemasDeGrilla,
  textoDeTurnosParaAgente,
  type GrillaSemanal,
} from "@/lib/turnos";

const ZONA = "America/Argentina/Buenos_Aires";
const ba = (fecha: string, hora: string) => {
  const [h, m] = hora.split(":").map(Number);
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCHours(h! + 3, m!);
  return d.toISOString();
};
const hora = (iso: string) => {
  const d = new Date(Date.parse(iso) - 3 * 3_600_000);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
// 2026-12-10 es jueves; 2026-12-09, miércoles; 2026-12-11, viernes.
const JUEVES = "2026-12-10";
const MIERCOLES = "2026-12-09";
const VIERNES = "2026-12-11";

/** Los horarios fijos del Dr. Leandro J. Azize los jueves (respuestas del 7/12). */
const P = "tipo_primera";
const C = "tipo_control";
const fijo = (h: string, minutos: number, tipos: string[]) => ({ hora: h, minutos, tipos });
const MANANA = [
  fijo("08:00", 15, [C, P]),
  fijo("08:15", 15, [C]),
  fijo("08:30", 15, [C]),
  fijo("08:45", 30, [P]),
  fijo("09:15", 15, [C]),
  fijo("09:30", 15, [C, P]),
  fijo("09:45", 15, [C]),
  fijo("10:00", 30, [P]),
  fijo("10:30", 30, [P]),
  fijo("11:00", 15, [C]),
  fijo("11:15", 30, [P]),
  fijo("11:45", 30, [P]),
  fijo("12:15", 15, [C]),
  fijo("12:30", 15, [C]),
  fijo("12:45", 15, [C]),
];
const GRILLA: GrillaSemanal = { mon: MANANA, tue: MANANA, thu: MANANA };
const HORARIO = { mon: [{ start: "08:00", end: "12:45" }], thu: [{ start: "08:00", end: "12:45" }], wed: [{ start: "13:00", end: "18:45" }] };

describe("horarios fijos (v11)", () => {
  it("normaliza: hora válida, sin pisarse, en orden y sin tipos repetidos", () => {
    expect(
      normalizarGrilla({
        mon: [fijo("09:00", 15, [C, C]), fijo("08:00", 30, []), fijo("08:15", 15, []), { hora: "25:00", minutos: 15 }],
        xyz: [fijo("08:00", 15, [])],
      })
    ).toEqual({ mon: [fijo("08:00", 30, []), fijo("09:00", 15, [C])] });
  });

  it("avisa los horarios que se pisan", () => {
    expect(problemasDeGrilla({ thu: [fijo("08:00", 30, []), fijo("08:15", 15, [])] })).toEqual(["Jueves: 8:00 y 8:15 se pisan"]);
    expect(problemasDeGrilla(GRILLA)).toEqual([]);
    expect(problemasDeGrilla(null)).toEqual([]);
  });

  it("las celdas del día son los horarios fijos; sin grilla ese día, el paso dentro de la franja", () => {
    const agenda = { horario: HORARIO, grilla: GRILLA, pasoMinutos: 15 };
    expect(celdasDelDia({ fecha: JUEVES, agenda, zona: ZONA })).toHaveLength(15);
    // El miércoles no tiene grilla: la franja de 13 a 18:45 cada 30 minutos da 11 lugares.
    const miercoles = celdasDelDia({ fecha: MIERCOLES, agenda: { ...agenda, pasoMinutos: 30 }, zona: ZONA });
    expect(miercoles.map((c) => hora(c.inicio))).toEqual(["13:00", "13:30", "14:00", "14:30", "15:00", "15:30", "16:00", "16:30", "17:00", "17:30", "18:00"]);
    expect(celdasDelDia({ fecha: VIERNES, agenda, zona: ZONA })).toEqual([]);
  });

  it("una primera consulta solo empieza en un horario que la admite y entra entera", () => {
    const primera = iniciosDelDia({ fecha: JUEVES, horario: HORARIO, grilla: GRILLA, tipoId: P, zona: ZONA, pasoMinutos: 15, duracionMinutos: 30 });
    expect(primera.map(hora)).toEqual(["8:00", "8:45", "9:30", "10:00", "10:30", "11:15", "11:45"]);
    const control = iniciosDelDia({ fecha: JUEVES, horario: HORARIO, grilla: GRILLA, tipoId: C, zona: ZONA, pasoMinutos: 15, duracionMinutos: 15 });
    expect(control.map(hora)).toEqual(["8:00", "8:15", "8:30", "9:15", "9:30", "9:45", "11:00", "12:15", "12:30", "12:45"]);
  });

  it("la primera de las 8:00 necesita libres las 8:00 y las 8:15", () => {
    const base = { desdeFecha: JUEVES, hastaFecha: JUEVES, horario: HORARIO, grilla: GRILLA, zona: ZONA, pasoMinutos: 15, ahora: new Date(`${JUEVES}T00:00:00Z`), avisoMinutos: 0 };
    const ocupados = [{ desde: ba(JUEVES, "08:15"), hasta: ba(JUEVES, "08:30") }];
    const primera = iniciosLibres({ ...base, tipoId: P, duracionMinutos: 30, ocupados });
    expect(primera.map(hora)).not.toContain("8:00");
    expect(primera.map(hora)).toContain("8:45");
  });

  it("las celdas libres son las que no pisan nada ocupado", () => {
    const celdas = celdasDelDia({ fecha: JUEVES, agenda: { horario: HORARIO, grilla: GRILLA, pasoMinutos: 15 }, zona: ZONA });
    const libres = celdasLibres(celdas, [{ desde: ba(JUEVES, "08:45"), hasta: ba(JUEVES, "09:15") }]);
    expect(libres).toHaveLength(14);
    expect(celdasLibres(celdas, [], new Date(ba(JUEVES, "12:00")))).toHaveLength(3);
  });
});

describe("duración por profesional (v11)", () => {
  const control = { id: C, nombre: "Control", duracionMinutos: 30, porDefecto: false, profesionales: [], duraciones: { prof_j: 15 } };

  it("cada profesional con su duración, el resto con la del tipo", () => {
    expect(duracionCon(control, "prof_j")).toBe(15);
    expect(duracionCon(control, "prof_l")).toBe(30);
  });

  it("el agente lee la duración con cada uno", () => {
    const texto = textoDeTurnosParaAgente({
      nombre: "Dres. Azize",
      ajustes: { direccion: null, comoLlegar: null, coberturas: null, edades: null, politicaCancelacion: null, anticipacionDias: 0, avisoMinutos: 0 },
      profesionales: [
        { id: "prof_j", nombre: "Dr. Leandro J. Azize", especialidad: null, horario: {}, activo: true },
        { id: "prof_l", nombre: "Dr. Leandro Azize", especialidad: null, horario: {}, activo: true },
      ],
      tipos: [
        { ...control, honorarioCentavos: null },
        { nombre: "Primera consulta", duracionMinutos: 30, honorarioCentavos: null, profesionales: [] },
      ],
    });
    expect(texto).toContain("Control en el consultorio: dura 15 minutos con Dr. Leandro J. Azize y 30 minutos con Dr. Leandro Azize.");
    expect(texto).toContain("Primera consulta en el consultorio: dura 30 minutos.");
  });
});

describe("Preagenda (v11)", () => {
  it("con el ajuste prendido, el agente avisa que el turno espera confirmación", () => {
    expect(conInstruccionesTurnos(null, { preagenda: true })).toMatch(/8\. El turno que reservás queda pendiente/);
    expect(conInstruccionesTurnos(null)).not.toMatch(/queda pendiente/);
  });
});
