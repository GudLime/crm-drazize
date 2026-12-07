/**
 * 072 — Lo puro de los turnos de consultorio: el horario semanal de cada
 * profesional, los inicios posibles de un turno, qué dice la ficha que
 * escribe el cerebro, el reparto entre profesionales y el texto que el CRM
 * le suma al agente. Sin base ni reloj: se prueba solo
 * (`tests/unit/turnos.test.ts`).
 */

import type { GrillaSemanal, HorarioFijo, HorarioSemanal } from "@/lib/db/turnos-tables";
import { enumerar, fechaLarga, tramosDeDias } from "@/lib/reservas-agente";
import {
  WEEKDAYS,
  addDaysISO,
  dayIsoInTz,
  isValidInterval,
  weekdayKeyOf,
  zonedWallClockToUtc,
  type WeekdayKey,
} from "@/lib/time/slots";

export type { GrillaSemanal, HorarioFijo, HorarioSemanal };

/** Lo que ocupa un rato: un turno o un bloqueo, instantes ISO en UTC. */
export type Rato = { desde: string; hasta: string };

const pisa = (a: Rato, b: Rato) => Date.parse(a.desde) < Date.parse(b.hasta) && Date.parse(b.desde) < Date.parse(a.hasta);

export type ProfesionalBase = { id: string; nombre: string; activo: boolean; orden: number };
export type TipoBase = {
  id: string;
  nombre: string;
  duracionMinutos: number;
  porDefecto: boolean;
  profesionales: string[];
  /** v11 — Duración con un profesional en particular; el resto usa `duracionMinutos`. */
  duraciones?: Record<string, number>;
};

/** v11 — El valor de un tipo con un profesional: el suyo si lo tiene, si no el del tipo. */
export function honorarioCon(
  tipo: { honorarioCentavos: number | null; honorarios?: Record<string, number> },
  profesionalId: string
): number | null {
  const propio = tipo.honorarios?.[profesionalId];
  return typeof propio === "number" && propio > 0 ? propio : tipo.honorarioCentavos;
}

/** v11 — El último día del mes siguiente a `fecha` (AAAA-MM-DD). */
export function finDelMesSiguiente(fecha: string): string {
  const [a, m] = fecha.split("-").map(Number);
  // Día 0 del mes subsiguiente = último del siguiente.
  const d = new Date(Date.UTC(a!, m! + 1, 0, 12));
  return d.toISOString().slice(0, 10);
}

/** v11 — Lo que dura un tipo con un profesional: la suya si la tiene, si no la del tipo. */
export function duracionCon(tipo: Pick<TipoBase, "duracionMinutos" | "duraciones">, profesionalId: string): number {
  const propia = tipo.duraciones?.[profesionalId];
  return typeof propia === "number" && propia > 0 ? propia : tipo.duracionMinutos;
}

// ─── Horario semanal ────────────────────────────────────────────────────

const A_DIA_SEMANA: Record<WeekdayKey, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

/**
 * Deja solo franjas válidas («HH:MM» a «HH:MM», fin después del inicio), en
 * orden y sin solaparse dentro del mismo día. Lo que no sirve se descarta.
 */
export function normalizarHorario(raw: unknown): HorarioSemanal {
  const out: HorarioSemanal = {};
  if (!raw || typeof raw !== "object") return out;
  for (const dia of WEEKDAYS) {
    const lista = (raw as Record<string, unknown>)[dia];
    if (!Array.isArray(lista)) continue;
    const franjas = lista
      .filter(isValidInterval)
      .map((f) => ({ start: f.start, end: f.end }))
      .sort((a, b) => a.start.localeCompare(b.start));
    const limpias: { start: string; end: string }[] = [];
    for (const f of franjas) {
      const previa = limpias.at(-1);
      if (previa && f.start < previa.end) continue;
      limpias.push(f);
    }
    if (limpias.length) out[dia] = limpias;
  }
  return out;
}

/** Problemas de un horario cargado a mano, para avisarlos en vez de descartarlos callado. */
export function problemasDeHorario(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return ["El horario tiene que ser un objeto por día"];
  const problemas: string[] = [];
  for (const dia of WEEKDAYS) {
    const lista = (raw as Record<string, unknown>)[dia];
    if (lista === undefined) continue;
    if (!Array.isArray(lista)) {
      problemas.push(`${NOMBRE_DIA[dia]}: tiene que ser una lista de franjas`);
      continue;
    }
    for (const f of lista) {
      if (!isValidInterval(f)) problemas.push(`${NOMBRE_DIA[dia]}: una franja no es válida (HH:MM a HH:MM, el fin después del inicio)`);
    }
    const ordenadas = lista.filter(isValidInterval).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < ordenadas.length; i++) {
      if (ordenadas[i]!.start < ordenadas[i - 1]!.end) problemas.push(`${NOMBRE_DIA[dia]}: dos franjas se pisan`);
    }
  }
  return problemas;
}

const NOMBRE_DIA: Record<WeekdayKey, string> = {
  mon: "Lunes",
  tue: "Martes",
  wed: "Miércoles",
  thu: "Jueves",
  fri: "Viernes",
  sat: "Sábado",
  sun: "Domingo",
};

// ─── Horarios fijos (v11) ───────────────────────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const aMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/**
 * Deja solo horarios fijos válidos («HH:MM», de 5 a 480 minutos, sin pisarse
 * dentro del mismo día), en orden. Un día sin horarios no queda en la grilla.
 */
export function normalizarGrilla(raw: unknown): GrillaSemanal {
  const out: GrillaSemanal = {};
  if (!raw || typeof raw !== "object") return out;
  for (const dia of WEEKDAYS) {
    const lista = (raw as Record<string, unknown>)[dia];
    if (!Array.isArray(lista)) continue;
    const validos = lista
      .filter((h): h is HorarioFijo => {
        if (!h || typeof h !== "object") return false;
        const x = h as Partial<HorarioFijo>;
        return typeof x.hora === "string" && HHMM.test(x.hora) && Number.isInteger(x.minutos) && x.minutos! >= 5 && x.minutos! <= 480;
      })
      .map((h) => ({
        hora: h.hora,
        minutos: h.minutos,
        tipos: Array.isArray(h.tipos) ? [...new Set(h.tipos.filter((t): t is string => typeof t === "string" && t.length > 0))] : [],
      }))
      .sort((a, b) => a.hora.localeCompare(b.hora));
    const limpios: HorarioFijo[] = [];
    for (const h of validos) {
      const previo = limpios.at(-1);
      if (previo && aMinutos(h.hora) < aMinutos(previo.hora) + previo.minutos) continue;
      if (aMinutos(h.hora) + h.minutos > 24 * 60) continue;
      limpios.push(h);
    }
    if (limpios.length) out[dia] = limpios;
  }
  return out;
}

/** Problemas de una grilla cargada a mano, para avisarlos en vez de descartarlos callado. */
export function problemasDeGrilla(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw !== "object") return ["Los horarios fijos tienen que ser un objeto por día"];
  const problemas: string[] = [];
  for (const dia of WEEKDAYS) {
    const lista = (raw as Record<string, unknown>)[dia];
    if (lista === undefined) continue;
    if (!Array.isArray(lista)) {
      problemas.push(`${NOMBRE_DIA[dia]}: tiene que ser una lista de horarios`);
      continue;
    }
    const ordenados: { hora: string; minutos: number }[] = [];
    for (const h of lista) {
      const x = (h ?? {}) as Partial<HorarioFijo>;
      if (typeof x.hora !== "string" || !HHMM.test(x.hora)) problemas.push(`${NOMBRE_DIA[dia]}: un horario no es una hora válida (HH:MM)`);
      else if (!Number.isInteger(x.minutos) || x.minutos! < 5 || x.minutos! > 480) problemas.push(`${NOMBRE_DIA[dia]} ${x.hora}: la duración va de 5 a 480 minutos`);
      else ordenados.push({ hora: x.hora, minutos: x.minutos! });
    }
    ordenados.sort((a, b) => a.hora.localeCompare(b.hora));
    for (let i = 1; i < ordenados.length; i++) {
      const prev = ordenados[i - 1]!;
      if (aMinutos(ordenados[i]!.hora) < aMinutos(prev.hora) + prev.minutos) {
        problemas.push(`${NOMBRE_DIA[dia]}: ${quitarCeroHora(prev.hora)} y ${quitarCeroHora(ordenados[i]!.hora)} se pisan`);
      }
    }
  }
  return problemas;
}

const quitarCeroHora = (h: string) => h.replace(/^0/, "");

/** Cómo se dan los turnos de un profesional: su horario, su grilla (si tiene) y su paso. */
export type AgendaDe = { horario: HorarioSemanal; grilla?: GrillaSemanal | null; pasoMinutos: number };

/** Un lugar de la agenda de un día: un horario fijo o un tramo del paso. Instantes ISO en UTC. */
export type Celda = { inicio: string; minutos: number; tipos: string[] };

/**
 * Los lugares de un día, en orden: los horarios fijos si ese día tiene, si no
 * cada `pasoMinutos` dentro de cada franja (solo tramos enteros). Es la
 * capacidad del día y lo que la grilla muestra como huecos.
 */
export function celdasDelDia(input: { fecha: string; agenda: AgendaDe; zona: string }): Celda[] {
  const dia = weekdayKeyOf(input.fecha, input.zona);
  if (!dia) return [];
  const fijos = input.agenda.grilla?.[dia];
  if (fijos?.length) {
    return fijos.flatMap((h) => {
      const inicio = zonedWallClockToUtc(input.fecha, h.hora, input.zona);
      return inicio ? [{ inicio: inicio.toISOString(), minutos: h.minutos, tipos: h.tipos }] : [];
    });
  }
  const paso = input.agenda.pasoMinutos;
  if (paso <= 0) return [];
  const out: Celda[] = [];
  for (const f of input.agenda.horario[dia] ?? []) {
    const desde = zonedWallClockToUtc(input.fecha, f.start, input.zona);
    const hasta = zonedWallClockToUtc(input.fecha, f.end, input.zona);
    if (!desde || !hasta) continue;
    for (let t = desde.getTime(), guarda = 0; t + paso * 60_000 <= hasta.getTime() && guarda < 1000; t += paso * 60_000, guarda++) {
      out.push({ inicio: new Date(t).toISOString(), minutos: paso, tipos: [] });
    }
  }
  return out;
}

/** ¿Ese día manda la grilla de horarios fijos? */
export function usaGrilla(agenda: AgendaDe, fecha: string, zona: string): boolean {
  const dia = weekdayKeyOf(fecha, zona);
  return Boolean(dia && agenda.grilla?.[dia]?.length);
}

/** Los tramos continuos que cubren las celdas (dos celdas pegadas son un solo tramo). */
function tramosDe(celdas: readonly Celda[]): Rato[] {
  const tramos: { desde: number; hasta: number }[] = [];
  for (const c of [...celdas].sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio))) {
    const desde = Date.parse(c.inicio);
    const hasta = desde + c.minutos * 60_000;
    const ultimo = tramos.at(-1);
    if (ultimo && desde <= ultimo.hasta) ultimo.hasta = Math.max(ultimo.hasta, hasta);
    else tramos.push({ desde, hasta });
  }
  return tramos.map((t) => ({ desde: new Date(t.desde).toISOString(), hasta: new Date(t.hasta).toISOString() }));
}

/** Las celdas que no pisan nada ocupado (y, si se pide, que empiezan después de `minimo`). */
export function celdasLibres(celdas: readonly Celda[], ocupados: readonly Rato[], minimo?: Date): Celda[] {
  return celdas.filter((c) => {
    if (minimo && Date.parse(c.inicio) < minimo.getTime()) return false;
    const rato = { desde: c.inicio, hasta: new Date(Date.parse(c.inicio) + c.minutos * 60_000).toISOString() };
    return !ocupados.some((o) => pisa(rato, o));
  });
}

// ─── Inicios posibles ───────────────────────────────────────────────────

/**
 * Los inicios de un turno de `duracionMinutos` en un día, en UTC: cada
 * `pasoMinutos` desde el comienzo de cada franja, solo si el turno entero
 * entra en ella.
 */
export function iniciosDelDia(input: {
  fecha: string;
  horario: HorarioSemanal;
  zona: string;
  pasoMinutos: number;
  duracionMinutos: number;
  /** v11 — Con horarios fijos ese día, se empieza solo en uno que admita el tipo y el turno entero tiene que caer dentro de horarios fijos seguidos. */
  grilla?: GrillaSemanal | null;
  tipoId?: string | null;
}): string[] {
  const dia = weekdayKeyOf(input.fecha, input.zona);
  if (!dia || input.duracionMinutos <= 0) return [];
  if (input.grilla?.[dia]?.length) {
    const celdas = celdasDelDia({ fecha: input.fecha, agenda: { horario: input.horario, grilla: input.grilla, pasoMinutos: input.pasoMinutos }, zona: input.zona });
    const tramos = tramosDe(celdas);
    const dur = input.duracionMinutos * 60_000;
    return celdas
      .filter((c) => !c.tipos.length || (input.tipoId ? c.tipos.includes(input.tipoId) : false))
      .filter((c) => {
        const desde = Date.parse(c.inicio);
        return tramos.some((t) => desde >= Date.parse(t.desde) && desde + dur <= Date.parse(t.hasta));
      })
      .map((c) => c.inicio);
  }
  if (input.pasoMinutos <= 0) return [];
  const out: string[] = [];
  for (const f of input.horario[dia] ?? []) {
    const desde = zonedWallClockToUtc(input.fecha, f.start, input.zona);
    const hasta = zonedWallClockToUtc(input.fecha, f.end, input.zona);
    if (!desde || !hasta || hasta <= desde) continue;
    for (
      let t = desde.getTime(), guarda = 0;
      t + input.duracionMinutos * 60_000 <= hasta.getTime() && guarda < 1000;
      t += input.pasoMinutos * 60_000, guarda++
    ) {
      out.push(new Date(t).toISOString());
    }
  }
  return out;
}


/**
 * Los inicios libres de un profesional entre `desdeFecha` y `hastaFecha`
 * (días del consultorio, inclusive) para un turno de `duracionMinutos`: los
 * de su horario, menos lo que ya pasó o no llega al aviso mínimo, menos lo
 * que pisa un turno que ocupa o un bloqueo.
 */
export function iniciosLibres(input: {
  desdeFecha: string;
  hastaFecha: string;
  horario: HorarioSemanal;
  zona: string;
  pasoMinutos: number;
  duracionMinutos: number;
  grilla?: GrillaSemanal | null;
  tipoId?: string | null;
  ahora: Date;
  avisoMinutos: number;
  ocupados: readonly Rato[];
}): string[] {
  const minimo = input.ahora.getTime() + input.avisoMinutos * 60_000;
  const out: string[] = [];
  for (let fecha = input.desdeFecha, guarda = 0; fecha <= input.hastaFecha && guarda < 400; fecha = addDaysISO(fecha, 1), guarda++) {
    for (const inicio of iniciosDelDia({ ...input, fecha })) {
      if (Date.parse(inicio) < minimo) continue;
      const rato = { desde: inicio, hasta: new Date(Date.parse(inicio) + input.duracionMinutos * 60_000).toISOString() };
      if (input.ocupados.some((o) => pisa(rato, o))) continue;
      out.push(inicio);
    }
  }
  return out;
}

/** El último día que se puede dar turno: hoy más la anticipación, en la zona del consultorio. */
export function horizonte(
  ahora: Date,
  zona: string,
  anticipacionDias: number,
  /** v11 — Como mucho hasta el fin del mes siguiente. */
  hastaMesSiguiente = false
): { hoy: string; hasta: string } {
  const hoy = dayIsoInTz(ahora, zona);
  const porDias = addDaysISO(hoy, anticipacionDias);
  if (!hastaMesSiguiente) return { hoy, hasta: porDias };
  const tope = finDelMesSiguiente(hoy);
  return { hoy, hasta: porDias < tope ? porDias : tope };
}

/** ¿El profesional atiende ese día de la semana? Para distinguir «no atiende» de «lleno». */
export function atiendeEseDia(horario: HorarioSemanal, fecha: string, zona: string): boolean {
  const dia = weekdayKeyOf(fecha, zona);
  return Boolean(dia && (horario[dia]?.length ?? 0) > 0);
}

// ─── Reparto entre profesionales ────────────────────────────────────────

export type InicioConProfesional = { inicio: string; profesionalId: string };

/**
 * Junta los inicios libres de varios profesionales en una sola lista, uno por
 * instante: si dos están libres a la misma hora se ofrece el que tiene menos
 * turnos ese día y, si empatan, el que va primero en el orden. Así cada
 * instante ofrecido apunta a un único profesional.
 */
export function repartir(
  porProfesional: readonly { profesionalId: string; orden: number; inicios: readonly string[] }[],
  turnosDelDia: (profesionalId: string, inicio: string) => number
): InicioConProfesional[] {
  const elegido = new Map<number, { profesionalId: string; carga: number; orden: number }>();
  for (const p of porProfesional) {
    for (const inicio of p.inicios) {
      const t = Date.parse(inicio);
      const carga = turnosDelDia(p.profesionalId, inicio);
      const actual = elegido.get(t);
      if (!actual || carga < actual.carga || (carga === actual.carga && p.orden < actual.orden)) {
        elegido.set(t, { profesionalId: p.profesionalId, carga, orden: p.orden });
      }
    }
  }
  return [...elegido.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, e]) => ({ inicio: new Date(t).toISOString(), profesionalId: e.profesionalId }));
}

// ─── La ficha que escribe el cerebro ────────────────────────────────────

const TITULOS = new Set(["dr", "dra", "doctor", "doctora", "lic", "licenciado", "licenciada", "prof", "profesor", "profesora"]);
const RELLENO = new Set(["el", "la", "los", "las", "con", "a", "al", "de", "del", "y", "por", "favor", "quiero", "prefiero"]);

/** Minúsculas, sin tildes, sin puntuación y sin títulos («Dr.», «Lic.»). */
export function normalizarNombre(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter((p) => p && !TITULOS.has(p))
    .join(" ");
}

const textoDe = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export type ProfesionalPedido =
  | { estado: "sin_dato" }
  | { estado: "uno"; id: string }
  /** El nombre coincide con más de uno («Azize» con dos Azize): se ofrece entre esos. */
  | { estado: "varios"; ids: string[] }
  | { estado: "desconocido"; texto: string };

/**
 * A quién pidió el paciente según la ficha (`profesional`, `doctor`,
 * `medico`). Compara sin tildes, mayúsculas ni títulos: «dr azize» encuentra
 * a «Dr. Leandro Azize». Solo entre los activos.
 */
export function profesionalDeFicha(
  ficha: Record<string, unknown> | null | undefined,
  profesionales: readonly ProfesionalBase[]
): ProfesionalPedido {
  const crudo = textoDe(ficha?.profesional) || textoDe(ficha?.doctor) || textoDe(ficha?.medico) || textoDe(ficha?.médico);
  const pedido = normalizarNombre(crudo);
  if (!pedido || ["cualquiera", "indistinto", "el que sea", "da igual", "cualquier"].includes(pedido)) {
    return { estado: "sin_dato" };
  }
  const activos = profesionales.filter((p) => p.activo);
  const exacto = activos.filter((p) => normalizarNombre(p.nombre) === pedido);
  if (exacto.length === 1) return { estado: "uno", id: exacto[0]!.id };
  // «la doctora Ana», «con el Dr. Azize»: las palabras de relleno no son parte del nombre.
  const palabras = pedido.split(" ").filter((w) => !RELLENO.has(w));
  if (!palabras.length) return { estado: "sin_dato" };
  const contienen = activos.filter((p) => {
    const nombre = normalizarNombre(p.nombre).split(" ");
    return palabras.every((w) => nombre.includes(w));
  });
  if (contienen.length === 1) return { estado: "uno", id: contienen[0]!.id };
  if (contienen.length > 1) return { estado: "varios", ids: contienen.map((p) => p.id) };
  return { estado: "desconocido", texto: crudo };
}

const SINONIMOS_TIPO: { claves: string[]; buscar: string }[] = [
  { claves: ["primera", "primera vez", "nuevo", "nueva", "primer consulta", "primera consulta"], buscar: "primera" },
  { claves: ["control", "seguimiento", "revision", "chequeo", "consulta de control"], buscar: "control" },
];

/**
 * El tipo de consulta según la ficha (`tipo_consulta`, `tipo`, `consulta`):
 * el que se llama igual sin tildes ni mayúsculas, o por sinónimos obvios
 * («primera vez» → Primera consulta, «seguimiento» → Control). Sin dato o
 * sin coincidencia, `null`: se usa el tipo por defecto.
 */
export function tipoDeFicha(ficha: Record<string, unknown> | null | undefined, tipos: readonly TipoBase[]): string | null {
  const crudo = textoDe(ficha?.tipo_consulta) || textoDe(ficha?.tipo) || textoDe(ficha?.consulta);
  const pedido = normalizarNombre(crudo);
  if (!pedido) return null;
  const exacto = tipos.find((t) => normalizarNombre(t.nombre) === pedido);
  if (exacto) return exacto.id;
  for (const s of SINONIMOS_TIPO) {
    if (s.claves.some((c) => pedido === c || pedido.includes(c))) {
      const t = tipos.find((x) => normalizarNombre(x.nombre).includes(s.buscar));
      if (t) return t.id;
    }
  }
  const incluido = tipos.filter((t) => normalizarNombre(t.nombre).includes(pedido) || pedido.includes(normalizarNombre(t.nombre)));
  return incluido.length === 1 ? incluido[0]!.id : null;
}

/** El tipo que se usa: el de la ficha, si no el marcado por defecto, si no el primero. */
export function tipoAUsar<T extends TipoBase>(tipos: readonly T[], deFicha: string | null): T | null {
  return tipos.find((t) => t.id === deFicha) ?? tipos.find((t) => t.porDefecto) ?? tipos[0] ?? null;
}

/** ¿Este profesional da este tipo? Un tipo sin lista lo dan todos. */
export function daElTipo(tipo: Pick<TipoBase, "profesionales">, profesionalId: string): boolean {
  return tipo.profesionales.length === 0 || tipo.profesionales.includes(profesionalId);
}

/** El nombre para el turno: el de la ficha, si no el del contacto. */
export function nombreParaTurno(ficha: Record<string, unknown> | null | undefined, contacto: string | null): string {
  const deFicha = textoDe(ficha?.nombre);
  return deFicha || contacto?.trim() || "Sin nombre";
}

/** La etiqueta de un hueco con el profesional: «mar 9 dic, 10:00, con Dr. Leandro Azize». */
export function etiquetaConProfesional(etiqueta: string, profesional: string | null): string {
  return profesional ? `${etiqueta}, con ${profesional}` : etiqueta;
}

// ─── Lo que lee el agente ───────────────────────────────────────────────

/** «8», «18:45». */
function hora(h: string): string {
  const [hh, mm] = h.split(":");
  const n = Number(hh);
  return mm === "00" ? String(n) : `${n}:${mm}`;
}

/**
 * El horario semanal en una frase, agrupado por días iguales: «lunes,
 * martes, jueves y viernes de 8 a 15; miércoles de 13 a 18:45». `null` si no
 * atiende ningún día.
 */
export function horarioEnFrase(horario: HorarioSemanal): string | null {
  const grupos = new Map<string, number[]>();
  for (const dia of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const) {
    const franjas = horario[dia] ?? [];
    if (!franjas.length) continue;
    const clave = franjas.map((f) => `de ${hora(f.start)} a ${hora(f.end)}`).join(" y ");
    grupos.set(clave, [...(grupos.get(clave) ?? []), A_DIA_SEMANA[dia]]);
  }
  if (!grupos.size) return null;
  return [...grupos.entries()].map(([clave, dias]) => `${tramosDeDias(dias)} ${clave}`).join("; ");
}

/** «$ 25.000», sin centavos si son cero. */
export function honorarioEnTexto(centavos: number | null | undefined): string | null {
  if (centavos === null || centavos === undefined) return null;
  const pesos = centavos / 100;
  const entero = Number.isInteger(pesos);
  return `$${pesos.toLocaleString("es-AR", { minimumFractionDigits: entero ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export type DatosTurnosParaAgente = {
  nombre: string;
  ajustes: {
    direccion: string | null;
    comoLlegar: string | null;
    coberturas: string | null;
    edades: string | null;
    politicaCancelacion: string | null;
    anticipacionDias: number;
    avisoMinutos: number;
    hastaMesSiguiente?: boolean;
  };
  profesionales: readonly { id: string; nombre: string; especialidad: string | null; horario: HorarioSemanal; activo: boolean }[];
  tipos: readonly {
    nombre: string;
    duracionMinutos: number;
    honorarioCentavos: number | null;
    profesionales: string[];
    duraciones?: Record<string, number>;
    honorarios?: Record<string, number>;
  }[];
  /** Bloqueos que caen dentro de la anticipación, ya con la fecha del consultorio. */
  ausencias?: readonly { profesional: string | null; desdeFecha: string; hastaFecha: string; motivo: string | null }[];
};

/**
 * Los datos del consultorio (Ajustes → Turnos) en texto, para sumar al
 * conocimiento. Cada línea se entiende sola: al cerebro el conocimiento le
 * llega como un único texto y puede perder los encabezados. Un campo vacío no
 * escribe su línea.
 */
export function textoDeTurnosParaAgente(d: DatosTurnosParaAgente): string {
  const a = d.ajustes;
  const lineas = [`### Consultorio ${d.nombre}`.trim()];
  if (a.direccion?.trim()) lineas.push(`Dirección del consultorio: ${a.direccion.trim()}`);
  if (a.comoLlegar?.trim()) lineas.push(`Cómo llegar al consultorio: ${a.comoLlegar.trim()}`);
  const activos = d.profesionales.filter((p) => p.activo);
  if (activos.length) {
    lineas.push(`Profesionales del consultorio: ${enumerar(activos.map((p) => p.nombre))}.`);
  }
  for (const p of activos) {
    if (p.especialidad?.trim()) lineas.push(`Especialidad de ${p.nombre}: ${p.especialidad.trim()}.`);
    const frase = horarioEnFrase(p.horario);
    if (frase) lineas.push(`Horario de atención de ${p.nombre}: ${frase}.`);
  }
  const nombreDe = new Map(d.profesionales.map((p) => [p.id, p.nombre]));
  for (const t of d.tipos) {
    const quienes = t.profesionales.map((id) => nombreDe.get(id)).filter((n): n is string => Boolean(n));
    // v11 — Si dura distinto según el profesional, se dice con cada uno.
    const conQuien = activos.filter((p) => !t.profesionales.length || t.profesionales.includes(p.id));
    const duraciones = conQuien.map((p) => ({ nombre: p.nombre, minutos: duracionCon(t, p.id) }));
    const distintas = new Set(duraciones.map((x) => x.minutos)).size > 1;
    const partes = [
      distintas
        ? `dura ${enumerar(duraciones.map((x) => `${x.minutos} minutos con ${x.nombre}`))}`
        : `dura ${duraciones[0]?.minutos ?? t.duracionMinutos} minutos`,
    ];
    if (!distintas && quienes.length && quienes.length < activos.length) partes.push(`la da ${enumerar(quienes)}`);
    lineas.push(`${t.nombre} en el consultorio: ${enumerar(partes)}.`);
    // v11 — El valor, en su propia línea: con cada uno si cambia según el profesional.
    const valores = conQuien.map((p) => ({ nombre: p.nombre, plata: honorarioEnTexto(honorarioCon(t, p.id)) }));
    const conValor = valores.filter((v): v is { nombre: string; plata: string } => Boolean(v.plata));
    if (conValor.length && new Set(conValor.map((v) => v.plata)).size > 1) {
      lineas.push(`Valor de ${t.nombre} en el consultorio: ${enumerar(conValor.map((v) => `${v.plata} con ${v.nombre}`))}.`);
    } else if (conValor[0]) {
      lineas.push(`Valor de ${t.nombre} en el consultorio: ${conValor[0].plata}.`);
    }
  }
  if (a.coberturas?.trim()) lineas.push(`Coberturas del consultorio: ${a.coberturas.trim()}`);
  if (a.edades?.trim()) lineas.push(`Edades que atiende el consultorio: ${a.edades.trim()}`);
  if (a.politicaCancelacion?.trim()) lineas.push(`Política de cancelación del consultorio: ${a.politicaCancelacion.trim()}`);
  for (const x of d.ausencias ?? []) {
    const quien = x.profesional ?? "El consultorio";
    const cuando = x.desdeFecha === x.hastaFecha ? `el ${fechaLarga(x.desdeFecha)}` : `del ${fechaLarga(x.desdeFecha)} al ${fechaLarga(x.hastaFecha)}`;
    lineas.push(`${quien} no atiende ${cuando}${x.motivo?.trim() ? ` (${x.motivo.trim()})` : ""}.`);
  }
  if (a.hastaMesSiguiente) {
    lineas.push("Turnos del consultorio: se dan solo para este mes y el siguiente, nunca más adelante.");
  } else if (a.anticipacionDias > 0) {
    lineas.push(`Turnos del consultorio: se dan hasta con ${a.anticipacionDias} días de anticipación.`);
  }
  return lineas.length > 1 ? lineas.join("\n") : "";
}

/**
 * Reglas que el CRM le suma a las instrucciones cuando da turnos. Son
 * contrato: las claves que nombran son las que lee `profesionalDeFicha`,
 * `tipoDeFicha` y `nombreParaTurno`.
 */
export const INSTRUCCIONES_TURNOS = `
## Turnos (reglas del CRM, no las cambies)

1. Antes de consultar horarios, guardá en la ficha el tipo de consulta con la clave "tipo_consulta" (por ejemplo "Primera consulta" o "Control"). Si cambia, actualizalo antes de volver a consultar.
2. Si la persona pide un profesional en particular, guardá su nombre en la ficha con la clave "profesional" antes de consultar. Si le da igual, no guardes nada en esa clave.
3. Guardá el nombre del paciente para el turno en la ficha con la clave "nombre".
4. Cuando ofrezcas un horario, decí con qué profesional es, tal como viene en la etiqueta.
5. No preguntes síntomas ni motivos de consulta y no des indicaciones médicas. Si la persona describe una urgencia, indicale primero que vaya a una guardia o llame a emergencias, y después pasá la conversación a alguien del equipo.
6. Si el CRM no te deja consultar o reservar, o la persona quiere cambiar o cancelar un turno, pasá la conversación a alguien del equipo.
7. Cuando la persona pregunta por el consultorio (horarios, dirección, costos) o empieza a pedir un turno, movela a la etapa siguiente que te ofrece el CRM.
`.trim();

/** v11 — Con los turnos del agente en Preagenda, el paciente tiene que saber que todavía falta la confirmación. */
export const REGLA_PREAGENDA =
  "8. El turno que reservás queda pendiente: alguien del equipo lo confirma. Decíselo a la persona y no le digas que ya está confirmado.";

export function conInstruccionesTurnos(instrucciones: string | null, opciones: { preagenda?: boolean } = {}): string {
  const reglas = opciones.preagenda ? `${INSTRUCCIONES_TURNOS}\n${REGLA_PREAGENDA}` : INSTRUCCIONES_TURNOS;
  return instrucciones?.trim() ? `${instrucciones.trim()}\n\n${reglas}` : reglas;
}

/** Del día de la semana (0 = domingo) a la clave del horario. */
export function claveDeDia(dia: number): WeekdayKey {
  return (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[dia] ?? "mon";
}
