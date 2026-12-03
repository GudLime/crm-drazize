/**
 * Vocabulario de Ventas de la constructora. Vive en `lib/` para que la
 * pantalla y la API hablen de los mismos valores sin arrastrar la base.
 *
 * Los metros totales no se persisten: se calculan. Así un departamento no
 * puede mostrar un total que no cierre con sus tres superficies.
 */

export const ESTADOS_EDIFICIO = [
  { value: "en_construccion", label: "En construcción" },
  { value: "terminado", label: "Terminado" },
  { value: "en_pozo", label: "En pozo" },
  { value: "a_construir", label: "A construir" },
] as const;

export const ESTADOS_UNIDAD = [
  { value: "disponible", label: "Disponible" },
  { value: "consultar", label: "Consultar disponibilidad" },
  { value: "reservado", label: "Reservado" },
  { value: "vendido", label: "Vendido" },
] as const;

export const TIPOLOGIAS = [
  { value: "1_ambiente", label: "1 ambiente" },
  { value: "2_ambientes", label: "2 ambientes" },
  { value: "3_ambientes", label: "3 ambientes" },
  { value: "4_ambientes", label: "4 ambientes" },
  { value: "triplex", label: "Triplex" },
] as const;

/**
 * Rediseño (D2) — Ambientes de interés de una oportunidad: números (varios).
 * Reemplazan a «1–4 ambientes / triplex» de `TIPOLOGIAS` en la oportunidad
 * (la unidad sigue usando `TIPOLOGIAS`). Triplex cuenta como 4.
 */
export const AMBIENTES = [1, 2, 3, 4, 5] as const;
export const MAX_AMBIENTES = 10;

export function etiquetaAmbientes(n: number): string {
  return n === 1 ? "1 ambiente" : `${n} ambientes`;
}

/** Unidades tipo en orden natural: 1A, 1B, 2A, 10A. */
export function ordenarTipologiasUnidad(ts: readonly string[]): string[] {
  const cmp = new Intl.Collator("es", { numeric: true, sensitivity: "base" }).compare;
  return [...new Set(ts)].sort(cmp);
}

/** «2_ambientes» → 2; «triplex» → 4. */
export function ambientesDeTipologia(t: string): number | null {
  if (t === "triplex") return 4;
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * El origen de la oportunidad ya no es una lista fija: se configura en
 * Ajustes → Orígenes (nombre e ícono). Ver `src/lib/origenes.ts`.
 */

export const ESTADOS_OPORTUNIDAD = [
  { value: "recibido", label: "Recibido" },
  { value: "en_charlas", label: "En charlas" },
  { value: "conoce_informacion", label: "Conoce información" },
  { value: "visito", label: "Visitó" },
  { value: "reservo", label: "Reservó" },
  { value: "compro", label: "Compró" },
  { value: "no_calificado", label: "No calificado" },
  { value: "perdido", label: "Perdido" },
] as const;

export const TIPOS_OPORTUNIDAD = [
  { value: "venta", label: "Venta" },
  { value: "alquiler", label: "Alquiler" },
  { value: "inmobiliaria", label: "Inmobiliaria" },
] as const;

export const MOTIVOS_CIERRE = [
  "Compró",
  "Compró en otro lado",
  "Compró con una inmobiliaria",
  "Presupuesto insuficiente",
  "Busca menos metros",
  "Busca más metros",
  "Busca de pozo",
  "Busca terminado",
  "No le gusta la zona",
  "No tenemos disponibilidad",
  "No tenemos el producto que busca",
  "No responde",
  "Solo pidió info",
  "Pausó la búsqueda",
  "Depende de la venta",
] as const;

/** Lo que una persona del equipo hace a mano. La IA no crea ni cierra estas. */
export const TIPOS_TAREA = [
  { value: "llamada", label: "Llamada" },
  { value: "visita", label: "Visita" },
  // El valor guardado sigue siendo `mensaje`: se muestra como WhatsApp.
  { value: "mensaje", label: "WhatsApp" },
  { value: "reunion", label: "Reunión" },
  // El valor guardado sigue siendo `correo`: se muestra como Mail.
  { value: "correo", label: "Mail" },
  /** 0058 — Genérica, para lo que no encaja en los otros tipos. */
  { value: "tarea", label: "Tarea" },
] as const;

export const ESTADOS_TAREA = [
  { value: "realizar", label: "Pendiente" },
  { value: "no_responde", label: "No responde" },
  /** 0063 — Un WhatsApp o un mail que sale solo a su hora. */
  { value: "programado", label: "Programado" },
  { value: "listo", label: "Hecha" },
] as const;

/**
 * v3 — Cada tipo tiene sus estados. Los valores guardados son los de siempre
 * (`realizar` es «pendiente», `listo` es «cerrada»); cambia cómo se llaman:
 * una llamada cerrada es «Atendió», un WhatsApp o un mail cerrado, «Enviado».
 */
export function estadosDeTipo(tipo: string): { value: EstadoTarea; label: string }[] {
  switch (tipo) {
    case "llamada":
      return [
        { value: "realizar", label: "Pendiente" },
        { value: "listo", label: "Atendió" },
        { value: "no_responde", label: "No atendió" },
      ];
    case "mensaje":
    case "correo":
      return [
        { value: "realizar", label: "Pendiente" },
        { value: "programado", label: "Programado" },
        { value: "listo", label: "Enviado" },
      ];
    default:
      return [
        { value: "realizar", label: "Pendiente" },
        { value: "listo", label: "Hecha" },
      ];
  }
}

/** El nombre del estado según el tipo («Atendió», «Enviado», «Hecha»…). */
export function etiquetaDeEstado(tipo: string, estado: string): string {
  return (
    estadosDeTipo(tipo).find((e) => e.value === estado)?.label ??
    ESTADOS_TAREA.find((e) => e.value === estado)?.label ??
    estado
  );
}

/** Si el estado vale para el tipo (una tarea no queda «Programada»). */
export function estadoValidoParaTipo(tipo: string, estado: string): boolean {
  return estadosDeTipo(tipo).some((e) => e.value === estado);
}

export type EstadoEdificio = (typeof ESTADOS_EDIFICIO)[number]["value"];
export type EstadoUnidad = (typeof ESTADOS_UNIDAD)[number]["value"];
export type Tipologia = (typeof TIPOLOGIAS)[number]["value"];
export type EstadoOportunidad = (typeof ESTADOS_OPORTUNIDAD)[number]["value"];
export type TipoOportunidad = (typeof TIPOS_OPORTUNIDAD)[number]["value"];
export type TipoTarea = (typeof TIPOS_TAREA)[number]["value"];
export type EstadoTarea = (typeof ESTADOS_TAREA)[number]["value"];

const valores = <T extends readonly { value: string }[] | readonly string[]>(opciones: T) =>
  opciones.map((o) => (typeof o === "string" ? o : o.value));

export const VALORES_ESTADO_EDIFICIO = valores(ESTADOS_EDIFICIO);
export const VALORES_ESTADO_UNIDAD = valores(ESTADOS_UNIDAD);
export const VALORES_TIPOLOGIA = valores(TIPOLOGIAS);
export const VALORES_ESTADO_OPORTUNIDAD = valores(ESTADOS_OPORTUNIDAD);
export const VALORES_TIPO_OPORTUNIDAD = valores(TIPOS_OPORTUNIDAD);
export const VALORES_MOTIVO = valores(MOTIVOS_CIERRE);
export const VALORES_TIPO_TAREA = valores(TIPOS_TAREA);
export const VALORES_ESTADO_TAREA = valores(ESTADOS_TAREA);


export function etiqueta(
  opciones: readonly { value: string; label: string }[],
  value: string | null | undefined
): string {
  if (!value) return "—";
  return opciones.find((o) => o.value === value)?.label ?? value;
}

export type Superficies = {
  cubiertos: number | null;
  semicubiertos: number | null;
  descubiertos: number | null;
};

/** Suma las superficies cargadas. Sin ninguna, no hay total (no es cero). */
export function metrosTotales(m: Superficies): number | null {
  const partes = [m.cubiertos, m.semicubiertos, m.descubiertos].filter(
    (n): n is number => n != null && Number.isFinite(n)
  );
  if (partes.length === 0) return null;
  const suma = partes.reduce((a, b) => a + b, 0);
  return Math.round(suma * 100) / 100;
}

/**
 * El interés de una oportunidad es un edificio, un departamento, o ninguno.
 * Si hay departamento, el edificio es el suyo: no se puede interesar en una
 * unidad de otro edificio.
 */
export function resolverInteres(input: {
  edificioId: string | null;
  departamento: { id: string; edificioId: string } | null;
}): { ok: true; edificioId: string | null; departamentoId: string | null } | { ok: false; error: string } {
  if (input.departamento) {
    if (input.edificioId && input.edificioId !== input.departamento.edificioId) {
      return { ok: false, error: "El departamento no pertenece a ese edificio" };
    }
    return {
      ok: true,
      edificioId: input.departamento.edificioId,
      departamentoId: input.departamento.id,
    };
  }
  return { ok: true, edificioId: input.edificioId, departamentoId: null };
}

export function metrosTexto(n: number | null): string {
  if (n == null) return "—";
  return `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(n)} m²`;
}

/* ============================================================
 * 068 — Tipo de contacto y reglas de la oportunidad abierta
 * ============================================================ */

/**
 * v4 — Lo que la persona ES, con selección múltiple: un cliente puede ser
 * también proveedor, un inquilino puede comprar más adelante. Lo que BUSCA
 * (comprar, alquilar, una inmobiliaria que pregunta) va en el tipo de la
 * oportunidad. «Lead» ya no es un tipo: ser lead es tener una oportunidad.
 */
/** v10 — La advertencia antes de pasar un contacto a «De la empresa». */
export const AVISO_PASAR_A_EMPRESA =
  "Al marcarlo «De la empresa» se borran sus oportunidades, con sus tareas, y no se pueden recuperar. ¿Seguimos?";

export const TIPOS_CONTACTO = [
  { value: "cliente", label: "Cliente" },
  { value: "proveedor", label: "Proveedor" },
  { value: "inquilino", label: "Inquilino" },
  { value: "inmobiliaria", label: "Inmobiliaria" },
  { value: "propio", label: "De la empresa" },
] as const;

export type TipoContacto = (typeof TIPOS_CONTACTO)[number]["value"];
export const VALORES_TIPO_CONTACTO = valores(TIPOS_CONTACTO) as TipoContacto[];

/** Los tipos válidos de una lista, sin repetir y en el orden del catálogo. */
export function tiposValidos(raw: readonly unknown[] | null | undefined): TipoContacto[] {
  const set = new Set((raw ?? []).filter((t): t is TipoContacto => VALORES_TIPO_CONTACTO.includes(t as TipoContacto)));
  return VALORES_TIPO_CONTACTO.filter((t) => set.has(t));
}

/**
 * v4 — Quién atiende la IA (decidido 24/11), según la oportunidad:
 * - con una oportunidad abierta, solo si es de Venta (o sin tipo);
 * - sin oportunidad, si el contacto no es Proveedor, Propio ni Inmobiliaria
 *   (pregunta el motivo y sigue con sus reglas).
 * Alquiler e Inmobiliaria los atiende una persona.
 */
export function iaAtiende(input: {
  tipos: readonly string[];
  oportunidadAbierta: { tipo: string | null } | null;
}): boolean {
  if (input.oportunidadAbierta) {
    const t = input.oportunidadAbierta.tipo;
    return t == null || t === "venta";
  }
  return !input.tipos.some((t) => t === "proveedor" || t === "propio" || t === "inmobiliaria");
}

/** Abiertas = la oportunidad sigue viva (puede haber una por edificio). */
export const ESTADOS_ABIERTOS: readonly EstadoOportunidad[] = [
  "recibido",
  "en_charlas",
  "conoce_informacion",
  "visito",
  "reservo",
];

export function estaAbierta(estado: EstadoOportunidad): boolean {
  return ESTADOS_ABIERTOS.includes(estado);
}

/**
 * La lista de oportunidades separa «Abiertas» (las que todavía hay que
 * trabajar) de «Cerradas». Para la lista, Reservó ya cuenta como cerrada.
 */
export const ESTADOS_ABIERTOS_LISTA: readonly EstadoOportunidad[] = [
  "recibido",
  "en_charlas",
  "conoce_informacion",
  "visito",
];

export type Situacion = "abiertas" | "cerradas";

export function situacionDe(estado: EstadoOportunidad): Situacion {
  return ESTADOS_ABIERTOS_LISTA.includes(estado) ? "abiertas" : "cerradas";
}

/** El camino principal, en orden: lo que muestra el panel como pasos. */
export const CAMINO_OPORTUNIDAD: readonly EstadoOportunidad[] = [
  "recibido",
  "en_charlas",
  "conoce_informacion",
  "visito",
  "reservo",
  "compro",
];

/** Hasta dónde llega la IA sola, en orden. Lo demás lo marca una persona. */
export const ESTADOS_DE_LA_IA: readonly EstadoOportunidad[] = [
  "recibido",
  "en_charlas",
  "conoce_informacion",
];

/**
 * A qué etapas puede mover la IA una oportunidad que está en `actual`: solo
 * hacia adelante y dentro de las suyas. Desde una etapa que no es de la IA
 * (Visitó, No responde…) no mueve nada: ahí manda una persona.
 */
export function siguientesParaLaIA(actual: EstadoOportunidad): EstadoOportunidad[] {
  const i = ESTADOS_DE_LA_IA.indexOf(actual);
  if (i < 0) return [];
  return ESTADOS_DE_LA_IA.slice(i + 1);
}

function sinAcentos(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/** El valor de un estado a partir de lo que mande el cerebro: clave o etiqueta. */
export function resolverEstadoOportunidad(pedido: string): EstadoOportunidad | null {
  const p = sinAcentos(pedido).replace(/\s+/g, "_");
  const hit = ESTADOS_OPORTUNIDAD.find(
    (e) => e.value === p || sinAcentos(e.label).replace(/\s+/g, "_") === p
  );
  return hit?.value ?? null;
}

/**
 * v4 — Lo que deja la IA en la ficha («tipo_contacto»), traducido al modelo
 * nuevo: lo que busca va a la oportunidad (Venta, Alquiler, Inmobiliaria) y
 * lo que es, al contacto. Tolera mayúsculas, acentos, plurales y sinónimos;
 * Mateo sigue mandando un solo valor («lead», «comprador»…) y sigue andando.
 * Lo que no reconoce es `null` (mejor sin clasificar que mal clasificado).
 */
export type ClasificacionIa = {
  oportunidad: TipoOportunidad | null;
  contacto: TipoContacto | null;
};

export function normalizarTipoContacto(raw: unknown): ClasificacionIa | null {
  if (typeof raw !== "string") return null;
  const v = sinAcentos(raw).replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!v) return null;
  const sinonimos: [RegExp, ClasificacionIa][] = [
    [/^(lead|prospecto|interesado|cliente potencial|potencial|venta|compra)s?$/, { oportunidad: "venta", contacto: null }],
    [/^(alquiler|inquilino|alquila|busca alquiler)(es|s)?$/, { oportunidad: "alquiler", contacto: null }],
    [/^(comprador|ya compro|cliente|cliente actual|propietario)(es|s)?$/, { oportunidad: null, contacto: "cliente" }],
    [/^(inmobiliaria|corredor|broker|martillero)s?$/, { oportunidad: "inmobiliaria", contacto: "inmobiliaria" }],
    [/^(proveedor|contratista)(es|s)?$/, { oportunidad: null, contacto: "proveedor" }],
    [/^(propio|propio de war|de la empresa|interno|empleado)s?$/, { oportunidad: null, contacto: "propio" }],
  ];
  return sinonimos.find(([re]) => re.test(v))?.[1] ?? null;
}

/**
 * Tipologías a partir de texto libre ("2 ambientes, monoambiente", "tres
 * amb", "triplex"). Devuelve las reconocidas, sin repetir y en el orden del
 * catálogo.
 */
export function normalizarTipologias(raw: unknown): Tipologia[] {
  if (typeof raw !== "string") return [];
  const palabras: Record<string, number> = { un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4 };
  const encontradas = new Set<Tipologia>();
  for (const parte of sinAcentos(raw).split(/[,;/]|\sy\s|\so\s/)) {
    const t = parte.trim();
    if (!t) continue;
    if (/tri ?plex/.test(t)) {
      encontradas.add("triplex");
      continue;
    }
    if (/mono ?ambiente/.test(t)) {
      encontradas.add("1_ambiente");
      continue;
    }
    const m = t.match(/(\d+|un|uno|dos|tres|cuatro)\s*(amb|ambiente|ambientes)\b/);
    if (!m) continue;
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : palabras[m[1]!];
    if (n === 1) encontradas.add("1_ambiente");
    else if (n === 2) encontradas.add("2_ambientes");
    else if (n === 3) encontradas.add("3_ambientes");
    else if (n === 4) encontradas.add("4_ambientes");
  }
  return VALORES_TIPOLOGIA.filter((t): t is Tipologia =>
    encontradas.has(t as Tipologia)
  );
}

/**
 * Ambientes de interés (números) a partir de lo que mande una integración:
 * un número (`2`), una lista (`[1, 2]`, `["2", "3 ambientes"]`) o texto libre
 * («2 Ambientes», «Monoambiente», «1, 2 y 3 ambientes», «Unidad de interés:
 * 2 Ambientes», «triplex»). Un número suelto cuenta como ambientes. Devuelve
 * los reconocidos entre 1 y `MAX_AMBIENTES`, sin repetir y ordenados.
 */
const SEPARADOR_AMBIENTES = /\s*[,/-]\s*|\s+(?:y|o)\s+/;

export function ambientesDeTexto(raw: unknown): number[] {
  const palabras: Record<string, number> = { un: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };
  const encontrados = new Set<number>();
  const sumar = (n: number | undefined) => {
    if (n !== undefined && Number.isInteger(n) && n >= 1 && n <= MAX_AMBIENTES) encontrados.add(n);
  };
  const leerTexto = (texto: string) => {
    const t = sinAcentos(texto);
    if (/tri ?plex/.test(t)) sumar(4);
    if (/mono ?amb/.test(t)) sumar(1);
    // «2 ambientes», «tres amb.», «1, 2 y 3 ambientes» (los números de una lista
    // que termina en «ambientes» cuentan todos).
    const lista = /((?:\d+|un|uno|dos|tres|cuatro|cinco)(?:\s*(?:,|y|o|\/|-)\s*(?:\d+|un|uno|dos|tres|cuatro|cinco))*)\s*amb/g;
    let algunaConPalabra = false;
    for (const m of t.matchAll(lista)) {
      algunaConPalabra = true;
      for (const p of m[1]!.split(SEPARADOR_AMBIENTES)) {
        sumar(/^\d+$/.test(p) ? Number(p) : palabras[p]);
      }
    }
    // Solo números («2», «1, 2»): también valen.
    if (!algunaConPalabra && /^\s*\d+((\s*[,/-]\s*|\s+y\s+)\d+)*\s*$/.test(t)) {
      for (const p of t.split(SEPARADOR_AMBIENTES)) sumar(Number(p));
    }
  };
  const leer = (v: unknown) => {
    if (typeof v === "number") sumar(v);
    else if (typeof v === "string") leerTexto(v);
  };
  if (Array.isArray(raw)) raw.forEach(leer);
  else leer(raw);
  return [...encontrados].sort((a, b) => a - b);
}

/**
 * Edificios a partir de texto libre: cada parte separada por coma se compara,
 * sin acentos, con el nombre y la dirección. Una parte puede ser solo la
 * calle ("Olazábal") o el número de calle ("Gallo 716").
 */
export function resolverEdificiosPorNombre<T extends { id: string; nombre: string; direccion: string | null }>(
  raw: unknown,
  edificios: readonly T[]
): T[] {
  if (typeof raw !== "string") return [];
  const elegidos = new Map<string, T>();
  for (const parte of raw.split(/[,;/]|\sy\s/)) {
    const p = sinAcentos(parte);
    if (p.length < 3) continue;
    for (const e of edificios) {
      const nombre = sinAcentos(e.nombre);
      const dir = sinAcentos(e.direccion ?? "");
      if (nombre.includes(p) || p.includes(nombre) || (dir && (dir.includes(p) || p.includes(dir)))) {
        elegidos.set(e.id, e);
      }
    }
  }
  return [...elegidos.values()];
}
