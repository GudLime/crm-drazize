import type { HorarioSeguimiento } from "@/lib/seguimiento";
import type { BloqueInicio, ConfigCliente, PantallaMenu, PestanaBandeja } from "@/lib/motor/config";
import {
  CAMINO_OPORTUNIDAD,
  ESTADOS_ABIERTOS,
  ESTADOS_ABIERTOS_LISTA,
  ESTADOS_OPORTUNIDAD,
  MOTIVOS_CIERRE,
  type EstadoOportunidad,
} from "@/lib/ventas";

/**
 * 071 — El vocabulario de la oportunidad en esta instancia: cómo se llama,
 * qué etapas se ven y con qué nombre, qué motivos de cierre se ofrecen y si
 * lo inmobiliario existe.
 *
 * Las etapas siguen siendo las del núcleo: un restaurante llama «Confirmada»
 * a `recibido` y «Llegó» a `compro`. Así el historial, las estadísticas, las
 * reglas de etapa y el contrato con el cerebro no cambian; cambia lo que se
 * ve y lo que se puede elegir.
 *
 * Es puro y viaja al navegador: el servidor lo arma una vez desde
 * `CLIENTE_CONFIG` (`server/vocabulario.ts`) y lo baja por el layout.
 */
export type Vocabulario = {
  /** «Oportunidad», «Reserva». */
  singular: string;
  /** «Oportunidades», «Reservas». */
  plural: string;
  /** Título del grupo del menú. */
  grupoMenu: string;
  /** Las etapas que se ven, en orden, con su nombre en esta instancia. */
  estados: { value: EstadoOportunidad; label: string }[];
  /** El camino de la barra de avance y del Pipeline: las visibles, en el orden del núcleo. */
  camino: EstadoOportunidad[];
  /** Las que la lista cuenta como «Abiertas». */
  abiertosLista: EstadoOportunidad[];
  /** Las de cierre (las que no son abiertas), en el orden de `estados`. */
  cierres: EstadoOportunidad[];
  motivos: string[];
  /** v11 — Los cierres que piden motivo; null = todos (lo de siempre). */
  cierresConMotivo: EstadoOportunidad[] | null;
  /** El botón que abre el cierre en la barra de avance. */
  etiquetaCerrar: string;
  /**
   * v5 — Una persona no puede cerrar como perdida o no calificada sin motivo.
   * Sin «paso de cierre» (lo de siempre), sí; con paso de cierre, no.
   */
  motivoObligatorio: boolean;
  /**
   * Cambios 25/11 — El último paso tiene todos los cierres, la ganada también
   * (`pasoDeCierre` del cliente): la ganada sale del camino y va a `cierres`.
   */
  ganadaEnElCierre: boolean;
  /** Cambios 25/11 — Cada contacto nuevo nace con su oportunidad en `recibido`. */
  abrirConCadaLead: boolean;
  /** Cambios 25/11 — El panel del chat muestra la ficha. */
  fichaEnElChat: boolean;
  /** v11 — Si contesta una persona desde el CRM, la IA se apaga en ese chat. */
  pausarIaAlResponder: boolean;
  /** v11 — El aviso del turno pedido que reemplaza al «quedó confirmada» del agente; null = el del agente. */
  mensajeTurnoPedido: string | null;
  /** Minutos que la IA sigue contestando después de derivar (0 = se pausa al derivar). */
  graciaTrasDerivarMin: number;
  /** Cómo nombran a cada profesional en los chats (alias → nombre). */
  aliasProfesionales: Record<string, string>;
  /** Quien escribía antes de usar el CRM y no vino por la web: el origen que toma solo. */
  origenPacienteAnterior: { nombre: string; antesDe: string } | null;
  /** En qué horario salen los seguimientos de la IA; null = a cualquier hora. */
  horarioSeguimiento: HorarioSeguimiento | null;
  inmobiliario: boolean;
  cierrePorSinRespuesta: boolean;
  /** El menú de este cliente: orden de Trabajo, nombres y pantallas apagadas. */
  menu: {
    trabajo: PantallaMenu[] | null;
    nombres: Partial<Record<PantallaMenu, string>>;
    ocultas: PantallaMenu[];
    /** v11 — El interruptor de la IA en el menú. */
    interruptorIa: boolean;
  };
  /** Cambios 23/11 — Los bloques del Inicio; null = el de siempre. */
  inicio: { bloques: BloqueInicio[] | null };
  /** v11 — Pestañas de la Bandeja (null = Abiertos y Cerrados) y etiquetas en cada chat. */
  bandeja: { pestanas: PestanaBandeja[] | null; etiquetas: boolean; deTodos: boolean };
};

export const VOCABULARIO_POR_DEFECTO: Vocabulario = {
  singular: "Oportunidad",
  plural: "Oportunidades",
  grupoMenu: "Ventas",
  estados: ESTADOS_OPORTUNIDAD.map((e) => ({ value: e.value, label: e.label })),
  camino: [...CAMINO_OPORTUNIDAD],
  abiertosLista: [...ESTADOS_ABIERTOS_LISTA],
  cierres: ESTADOS_OPORTUNIDAD.map((e) => e.value).filter((e) => !ESTADOS_ABIERTOS.includes(e)),
  motivos: [...MOTIVOS_CIERRE],
  cierresConMotivo: null,
  etiquetaCerrar: "Cerrar",
  motivoObligatorio: true,
  ganadaEnElCierre: false,
  abrirConCadaLead: false,
  fichaEnElChat: true,
  pausarIaAlResponder: false,
  mensajeTurnoPedido: null,
  graciaTrasDerivarMin: 0,
  aliasProfesionales: {},
  origenPacienteAnterior: null,
  horarioSeguimiento: null,
  inmobiliario: true,
  cierrePorSinRespuesta: true,
  menu: { trabajo: null, nombres: {}, ocultas: [], interruptorIa: false },
  inicio: { bloques: null },
  bandeja: { pestanas: null, etiquetas: false, deTodos: false },
};

/** Arma el vocabulario a partir del archivo del cliente. Sin archivo, el de siempre. */
export function vocabularioDe(
  config:
    | (Pick<ConfigCliente, "oportunidad" | "inmobiliario"> & Partial<Pick<ConfigCliente, "menu" | "inicio" | "chat" | "bandeja" | "agente">>)
    | null
    | undefined
): Vocabulario {
  const inmobiliario = config?.inmobiliario ?? true;
  const menu = {
    trabajo: config?.menu?.trabajo ? [...new Set(config.menu.trabajo)] : null,
    nombres: { ...(config?.menu?.nombres ?? {}) },
    ocultas: [...new Set(config?.menu?.ocultar ?? [])] as PantallaMenu[],
    interruptorIa: config?.menu?.interruptorIa ?? false,
  };
  const inicio = { bloques: config?.inicio?.bloques ? [...new Set(config.inicio.bloques)] : null };
  const bandeja = {
    pestanas: config?.bandeja?.pestanas ? [...new Set(config.bandeja.pestanas)] : null,
    etiquetas: config?.bandeja?.etiquetas ?? false,
    deTodos: config?.bandeja?.deTodos ?? false,
  };
  const o = config?.oportunidad;
  const fichaEnElChat = config?.chat?.ficha ?? true;
  const pausarIaAlResponder = config?.chat?.pausarIaAlResponder ?? false;
  const mensajeTurnoPedido = config?.agente?.turnoPedido ?? null;
  const graciaTrasDerivarMin = config?.agente?.graciaTrasDerivarMin ?? 0;
  const aliasProfesionales = config?.agente?.aliasProfesionales ?? {};
  const origenPacienteAnterior = config?.agente?.origenPacienteAnterior ?? null;
  const horarioSeguimiento = config?.agente?.seguimiento ?? null;
  if (!o) return { ...VOCABULARIO_POR_DEFECTO, inmobiliario, menu, inicio, fichaEnElChat, pausarIaAlResponder, mensajeTurnoPedido, graciaTrasDerivarMin, aliasProfesionales, origenPacienteAnterior, horarioSeguimiento, bandeja };
  const estados = o.estados.map((e) => ({ value: e.estado, label: e.nombre }));
  const visibles = new Set(estados.map((e) => e.value));
  const ganadaEnElCierre = Boolean(o.pasoDeCierre);
  const cierres = estados.map((e) => e.value).filter((e) => !ESTADOS_ABIERTOS.includes(e));
  return {
    singular: o.nombre,
    plural: o.nombrePlural,
    grupoMenu: o.grupoMenu ?? VOCABULARIO_POR_DEFECTO.grupoMenu,
    estados,
    camino: CAMINO_OPORTUNIDAD.filter((e) => visibles.has(e) && !(ganadaEnElCierre && e === "compro")),
    // Con paso de cierre, todo lo que no se cerró sigue abierto (Confirmada también).
    abiertosLista: (ganadaEnElCierre ? ESTADOS_ABIERTOS : ESTADOS_ABIERTOS_LISTA).filter((e) => visibles.has(e)),
    // Con paso de cierre, la ganada va primera entre los cierres.
    cierres: ganadaEnElCierre ? [...cierres.filter((e) => e === "compro"), ...cierres.filter((e) => e !== "compro")] : cierres,
    motivos: o.motivosCierre ?? [...MOTIVOS_CIERRE],
    cierresConMotivo: o.cierresConMotivo ? [...new Set(o.cierresConMotivo)] : null,
    etiquetaCerrar: o.pasoDeCierre ?? "Cerrar",
    motivoObligatorio: !ganadaEnElCierre,
    ganadaEnElCierre,
    abrirConCadaLead: o.abrirConCadaLead,
    fichaEnElChat,
    pausarIaAlResponder,
    mensajeTurnoPedido,
    graciaTrasDerivarMin,
    aliasProfesionales,
    origenPacienteAnterior,
    horarioSeguimiento,
    inmobiliario,
    cierrePorSinRespuesta: o.cierrePorSinRespuesta,
    menu,
    inicio,
    bandeja,
  };
}

/** v11 — ¿Cerrar en este estado pide el motivo? */
export function pideMotivo(v: Vocabulario, estado: EstadoOportunidad): boolean {
  return !v.cierresConMotivo || v.cierresConMotivo.includes(estado);
}

/** v2 — Si el motivo de ese cierre es obligatorio: con `cierresConMotivo`, para esos; si no, la regla de siempre. */
export function motivoObligatorioPara(v: Vocabulario, estado: EstadoOportunidad): boolean {
  return v.cierresConMotivo ? v.cierresConMotivo.includes(estado) : v.motivoObligatorio;
}

/** ¿Esta pantalla está apagada en esta instancia? */
export function pantallaOculta(v: Vocabulario, p: PantallaMenu): boolean {
  return v.menu.ocultas.includes(p);
}

/** El nombre de una pantalla del menú en esta instancia. */
export function nombrePantalla(v: Vocabulario, p: PantallaMenu, porDefecto: string): string {
  return v.menu.nombres[p] ?? porDefecto;
}

const RUTA: Record<PantallaMenu, string> = {
  hoy: "/hoy",
  turnera: "/turnera",
  inicio: "/inicio",
  inbox: "/inbox",
  pipeline: "/pipeline",
  contacts: "/contacts",
  bookings: "/bookings",
  turnos: "/turnos",
  oportunidades: "/oportunidades",
  tareas: "/tareas",
  results: "/results",
};

/** A dónde se entra al abrir el CRM: Inicio, o sin Inicio la primera pantalla de Trabajo. */
export function rutaDeEntrada(v: Vocabulario): string {
  if (!pantallaOculta(v, "inicio")) return RUTA.inicio;
  // Citas y Turnos dependen de una bandera que este cálculo no ve: no se entra por ahí.
  const primera = (v.menu.trabajo ?? ["inbox"]).find((p) => !pantallaOculta(v, p) && p !== "bookings" && p !== "turnos" && p !== "turnera");
  return RUTA[primera ?? "inbox"];
}

/** El nombre de una etapa en esta instancia. Una oculta conserva el del núcleo. */
export function nombreEstado(v: Vocabulario, estado: string | null | undefined): string {
  if (!estado) return "—";
  return (
    v.estados.find((e) => e.value === estado)?.label ??
    ESTADOS_OPORTUNIDAD.find((e) => e.value === estado)?.label ??
    estado
  );
}

export function estadoVisible(v: Vocabulario, estado: string): boolean {
  return v.estados.some((e) => e.value === estado);
}

/** «oportunidad», «reserva»: para el medio de una frase. */
export function enFrase(palabra: string): string {
  return palabra.charAt(0).toLowerCase() + palabra.slice(1);
}

/**
 * Qué tiene de malo un cambio pedido por una persona: una etapa que esta
 * instancia no usa o un motivo que no ofrece. `null` si está bien. Lo que
 * escribe el sistema (el cierre por silencio, la reapertura) no pasa por acá.
 */
export function problemaDeVocabulario(
  v: Vocabulario,
  pedido: { estado?: string | null; motivoCierre?: string | null },
  /** Lo que ya tiene guardado: dejarlo como está nunca es un error. */
  actual?: { estado?: string | null; motivoCierre?: string | null }
): string | null {
  if (pedido.estado && pedido.estado !== actual?.estado && !estadoVisible(v, pedido.estado)) {
    return `«${pedido.estado}» no es una etapa de ${enFrase(v.plural)} en este CRM`;
  }
  if (
    pedido.motivoCierre &&
    pedido.motivoCierre !== actual?.motivoCierre &&
    !v.motivos.includes(pedido.motivoCierre)
  ) {
    return `«${pedido.motivoCierre}» no es un motivo de cierre de este CRM`;
  }
  // v11 — Con la lista de cierres con motivo, esos lo exigen.
  if (
    v.cierresConMotivo?.includes(pedido.estado as EstadoOportunidad) &&
    pedido.estado !== actual?.estado &&
    !pedido.motivoCierre?.trim()
  ) {
    return `Para cerrarla como ${nombreEstado(v, pedido.estado as EstadoOportunidad)}, elegí el motivo`;
  }
  // v5 — Cerrar como perdida o no calificada pide el motivo.
  if (
    !v.cierresConMotivo &&
    v.motivoObligatorio &&
    (pedido.estado === "perdido" || pedido.estado === "no_calificado") &&
    pedido.estado !== actual?.estado &&
    !pedido.motivoCierre?.trim()
  ) {
    return "Para cerrarla como perdida o no calificada, elegí el motivo de cierre";
  }
  return null;
}

/**
 * Todas las etapas del núcleo con el nombre de esta instancia: para MOSTRAR
 * una etapa (una oportunidad vieja puede estar en una que ya no se usa). Para
 * ELEGIR, `v.estados`.
 */
export function opcionesEstado(v: Vocabulario): { value: EstadoOportunidad; label: string }[] {
  return ESTADOS_OPORTUNIDAD.map((e) => ({ value: e.value, label: nombreEstado(v, e.value) }));
}

type GrupoConEtapas = {
  embudo: { estado: string; nombre: string; llegaron: number; avance: unknown }[];
  tiempos: { estado: string; nombre: string }[];
};

/**
 * Las estadísticas vienen con el camino del núcleo. Para esta instancia: solo
 * las etapas que usa, con su nombre, y el avance recalculado entre las que
 * quedan (de Confirmada a Llegó, sin las del medio).
 */
export function etapasDeLaInstancia<G extends GrupoConEtapas>(
  v: Vocabulario,
  grupo: G,
  avance: (llegaron: number, de: number) => G["embudo"][number]["avance"],
  opciones: { conGanada?: boolean } = {}
): G {
  // v11 — Con la ganada en el cierre (el consultorio), el camino termina antes;
  // el embudo de Resultados la suma al final: es el paso que importa.
  const etapas: string[] = [...v.camino];
  if (opciones.conGanada && !etapas.includes("compro") && estadoVisible(v, "compro")) etapas.push("compro");
  const embudo = grupo.embudo.filter((e) => etapas.includes(e.estado));
  return {
    ...grupo,
    embudo: embudo.map((e, i) => ({
      ...e,
      nombre: nombreEstado(v, e.estado),
      avance: i < embudo.length - 1 ? avance(embudo[i + 1]!.llegaron, e.llegaron) : null,
    })),
    tiempos: grupo.tiempos
      .filter((t) => v.camino.includes(t.estado as EstadoOportunidad))
      .map((t) => ({ ...t, nombre: nombreEstado(v, t.estado) })),
  };
}

/** El apodo de un profesional ("padre" → "Padre"), si el cliente le puso uno. */
export function apodoDe(nombre: string, alias: Record<string, string>): string | null {
  const a = Object.entries(alias).find(([, n]) => n.trim() === nombre.trim())?.[0];
  return a ? a.charAt(0).toUpperCase() + a.slice(1) : null;
}

/** Cómo se lo nombra en la Agenda y la Turnera: "Padre (Dr. Leandro J. Azize)"; sin apodo, el nombre. */
export function nombreConApodo(nombre: string, alias: Record<string, string>): string {
  const apodo = apodoDe(nombre, alias);
  return apodo ? `${apodo} (${nombre})` : nombre;
}

/** Turnos — `contact.profesional_id` con esto: la recepción dijo que no se atiende con ninguno (gana al último turno). */
export const SIN_PROFESIONAL = "ninguno";
