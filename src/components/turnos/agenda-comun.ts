/**
 * v11 — Lo que comparten las vistas de la agenda (Día, Semana, Mes y Lista):
 * los tipos de lo que devuelven las rutas, el color de cada profesional, las
 * fechas en palabras y cómo se ve cada estado de un turno.
 */

export type Tipo = {
  id: string;
  nombre: string;
  duracionMinutos: number;
  duraciones: Record<string, number>;
  porDefecto: boolean;
  profesionales: string[];
};

export type TurnoDia = {
  id: string;
  oportunidadId: string;
  contactId: string;
  profesionalId: string;
  nombre: string;
  contactoNombre: string;
  telefono: string | null;
  tipoNombre: string;
  inicio: string;
  hora: string;
  desde: number;
  duracionMinutos: number;
  estado: string;
  canal: string;
  notas: string | null;
  sobreturno: boolean;
  /** Cerrado como ausente (no vino). */
  ausente: boolean;
  origen: string | null;
  visitasAntes: number;
  tipoId?: string | null;
  conversationId?: string | null;
  /** Turnera: medio de pago y la nota interna con el doctor. */
  medioPago?: string | null;
  notaInterna?: string | null;
  notaAt?: string | null;
  notaRespuesta?: string | null;
  respuestaAt?: string | null;
};

export type Tramo = { desde: number; hasta: number };

export type BloqueoDia = {
  id: string;
  profesionalId: string | null;
  desde: string;
  hasta: string;
  motivo: string | null;
  desdeHora: string;
  hastaHora: string;
  /** Minutos del día, recortados a ese día. */
  minDesde: number;
  minHasta: number;
};

export type ProfesionalDia = {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
  franjas: { start: string; end: string }[];
  usaGrilla: boolean;
  atencion: Tramo[];
  horarioTexto: string;
  celdas: {
    inicio: string;
    desde: number;
    minutos: number;
    tipos: string[];
    libre: boolean;
  }[];
  turnos: TurnoDia[];
  bloqueos: BloqueoDia[];
};

export type Dia = {
  fecha: string;
  hoy: string;
  ahora: string;
  zonaHoraria: string;
  ventana: Tramo;
  tipos: Tipo[];
  profesionales: ProfesionalDia[];
};

export type Semana = {
  desde: string;
  hasta: string;
  hoy: string;
  ventana: Tramo;
  profesionales: { id: string; nombre: string; orden: number }[];
  dias: {
    fecha: string;
    profesionales: {
      id: string;
      atencion: Tramo[];
      turnos: {
        id: string;
        nombre: string;
        desde: number;
        minutos: number;
        estado: string;
        ausente: boolean;
        sobreturno: boolean;
      }[];
      bloqueos: {
        id: string;
        motivo: string | null;
        desde: number;
        hasta: number;
      }[];
    }[];
  }[];
};

export type Mes = {
  mes: string;
  hoy: string;
  columnas: number[];
  profesionales: { id: string; nombre: string; orden: number }[];
  dias: {
    fecha: string;
    delMes: boolean;
    feriado: string | null;
    profesionales: {
      id: string;
      atiende: boolean;
      capacidad: number;
      dados: number;
      libres: number | null;
      escasos: { nombre: string; n: number }[];
      bloqueo: string | null;
    }[];
  }[];
};

export type Vista = "dia" | "semana" | "mes" | "lista";

/**
 * El color de cada profesional por su orden: el primero lleva el acento de la
 * marca, los demás una paleta fija que se distingue en claro y en oscuro.
 */
// Los dos primeros bien opuestos (azul y naranja): casi siempre son dos profesionales.
const PALETA = ["var(--accent)", "#ea580c", "#7c3aed", "#15803d", "#be185d", "#0e7490"];
export function colorDe(orden: number): string {
  return PALETA[((orden % PALETA.length) + PALETA.length) % PALETA.length]!;
}

/** Un tinte del color sobre el fondo de la tarjeta (sirve en claro y en oscuro). */
export const tinte = (color: string, por = 16) => `color-mix(in srgb, ${color} ${por}%, var(--bg-raised))`;

/** Ocupan horario y se ven en la grilla; Cancelado libera y no se muestra. */
export const SE_VE = new Set(["recibido", "en_charlas", "conoce_informacion", "visito", "reservo", "compro", "no_calificado"]);
export const PREAGENDA = new Set(["recibido", "en_charlas", "conoce_informacion", "visito"]);

/** ¿Se ve en la grilla? Lo abierto, lo que asistió y el ausente; lo cancelado, no. */
export const seVe = (t: { estado: string; ausente?: boolean }) => Boolean(t.ausente) || SE_VE.has(t.estado);

/** El estado para pintar: el ausente tiene el suyo aunque esté cerrado como perdido. */
export const estadoVisual = (t: { estado: string; ausente?: boolean }) => (t.ausente ? "no_calificado" : t.estado);

/** Cómo se pinta un turno según su estado y el color del profesional. */
export function estiloDeTurno(estado: string, color: string): React.CSSProperties {
  if (estado === "compro")
    return {
      background: "var(--success-tint)",
      border: "1px solid var(--success)",
      color: "var(--text)",
    };
  if (estado === "no_calificado")
    return {
      background: "var(--warning-tint)",
      border: "1px solid var(--warning)",
      color: "var(--text)",
    };
  if (PREAGENDA.has(estado))
    return {
      background: "var(--bg-raised)",
      border: `1.5px dashed ${color}`,
      color: "var(--text)",
    };
  return {
    background: tinte(color, 18),
    border: `1px solid ${color}`,
    color: "var(--text)",
  };
}

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function sumarMeses(mes: string, n: number): string {
  const d = new Date(`${mes}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
}

const fmt = (opciones: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-AR", { ...opciones, timeZone: "UTC" });
const mediodia = (fecha: string) => new Date(`${fecha}T12:00:00Z`);

/** Solo la primera letra en mayúscula: «Jueves 3 de diciembre». */
export const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** «jueves 3 de diciembre» (sin la coma que pone el formato de es-AR). */
export const fechaLarga = (fecha: string) => fmt({ weekday: "long", day: "numeric", month: "long" }).format(mediodia(fecha)).replace(",", "");

/** «Jueves 3». */
export const diaCorto = (fecha: string) => conMayuscula(fmt({ weekday: "long", day: "numeric" }).format(mediodia(fecha)));

/** «3 de diciembre». */
export const diaYMes = (fecha: string) => fmt({ day: "numeric", month: "long" }).format(mediodia(fecha));

/** «Diciembre 2026». */
export const mesEnPalabras = (mes: string) => conMayuscula(fmt({ month: "long", year: "numeric" }).format(mediodia(`${mes}-15`)).replace(" de ", " "));

/** De minutos del día a «8:45». */
export const aHora = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

/** De minutos del día a «08:45», para un `<input type="time">`. */
export const aHoraInput = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** El apellido (la última palabra) para la vista Semana, donde no entra el nombre entero. */
export const apellido = (nombre: string) => nombre.trim().split(/\s+/).at(-1) ?? nombre;

/** Instante UTC de una hora de pared en la zona del consultorio. */
export function instante(fecha: string, minutos: number, zona: string): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  const guess = Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1, Number(fecha.slice(8, 10)), h, m);
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: zona,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(guess));
  const p = (t: string) => Number(partes.find((x) => x.type === t)?.value);
  const comoSeVe = Date.UTC(p("year"), p("month") - 1, p("day"), p("hour"), p("minute"));
  return new Date(guess - (comoSeVe - guess)).toISOString();
}

/** La fecha y los minutos del día de un instante, en la zona del consultorio. */
export function enZona(iso: string, zona: string): { fecha: string; minutos: number } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: zona,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(iso));
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? "00";
  return {
    fecha: `${p("year")}-${p("month")}-${p("day")}`,
    minutos: Number(p("hour")) * 60 + Number(p("minute")),
  };
}

export async function mensajeDe(res: Response | null, porDefecto: string): Promise<string> {
  const d = (await res?.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return d?.error?.message ?? porDefecto;
}

/** Lo que dura un tipo con un profesional. */
export const duracionCon = (t: Tipo, profesionalId: string) => t.duraciones[profesionalId] ?? t.duracionMinutos;

/** Los tipos que da un profesional (sin lista, todos). */
export const tiposDe = (tipos: readonly Tipo[], profesionalId: string) =>
  tipos.filter((t) => t.profesionales.length === 0 || t.profesionales.includes(profesionalId));
