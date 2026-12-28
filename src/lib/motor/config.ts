import { z } from "zod";

/**
 * Motor de objetos personalizados — el archivo de configuración de un cliente
 * (`clientes/<cliente>.json`). Puro: sin base ni servidor.
 *
 * Define la estructura del CRM de ese cliente: sus objetos (Edificio, Unidad,
 * Tratamiento…), los campos de cada uno y las relaciones entre ellos o con la
 * oportunidad. La estructura solo cambia desde acá (y por PR): ni el
 * administrador ni el cliente agregan columnas desde la interfaz.
 *
 * Dos clases de objeto:
 * - **Adoptado** (`adopta`): describe una tabla que ya existe (como
 *   `edificio` en WAR). El motor no crea ni toca su estructura; solo verifica
 *   que la tabla y las columnas existan.
 * - **Nuevo**: el motor crea su tabla `obj_<clave>` y le agrega las columnas
 *   que falten. Nunca borra ni cambia columnas existentes.
 */

/** Identificador de Postgres seguro para interpolar en DDL: minúsculas, dígitos y `_`. */
export const IDENTIFICADOR = /^[a-z][a-z0-9_]{0,62}$/;

export const TIPOS_CAMPO = [
  "texto",
  "numero",
  "moneda",
  "fecha",
  "seleccion",
  "seleccion_multiple",
  "booleano",
  "enlace",
  "imagen",
  "calculado",
  // Archivos subidos al CRM (guardados en el volumen de medios): fotos JPG,
  // un video MP4 y un documento PDF.
  "galeria",
  "video",
  "documento",
] as const;
export type TipoCampo = (typeof TIPOS_CAMPO)[number];

/** Los tipos que guardan archivos subidos. */
export const TIPOS_ARCHIVO = ["galeria", "video", "documento"] as const;
export type TipoArchivo = (typeof TIPOS_ARCHIVO)[number];
export function esTipoArchivo(tipo: TipoCampo): tipo is TipoArchivo {
  return (TIPOS_ARCHIVO as readonly string[]).includes(tipo);
}

/** Topes por defecto y máximos (los de WhatsApp: video 16 MB). */
export const LIMITES_ARCHIVO = {
  galeria: { maxArchivos: 6, maxArchivosTope: 20 },
  video: { maxMb: 16, maxMbTope: 16 },
  documento: { maxMb: 10, maxMbTope: 25 },
} as const;
/** Una foto ya achicada en el navegador no debería pasar de esto. */
export const MAX_MB_FOTO = 2;

/** Los tipos que el motor guarda en una columna propia (todos menos `calculado`). */
export function tieneColumna(tipo: TipoCampo): boolean {
  return tipo !== "calculado";
}

const clave = z
  .string()
  .regex(IDENTIFICADOR, "minúsculas, dígitos y _; empieza con letra; hasta 63 caracteres");

const opcionSchema = z.object({
  valor: z.string().min(1),
  nombre: z.string().min(1),
});

/** Resumen de los registros relacionados (como el rollup de Notion). */
const resumenSchema = z.object({
  relacion: clave,
  campo: clave.optional(),
  operacion: z.enum(["minimo", "maximo", "suma", "cantidad", "promedio"]),
  /** Solo los registros cuyo campo vale alguno de estos valores. */
  filtro: z.record(clave, z.array(z.string()).min(1)).optional(),
});

const campoSchema = z
  .object({
    clave,
    nombre: z.string().min(1),
    tipo: z.enum(TIPOS_CAMPO),
    /** Columna física; por defecto, la clave. En un objeto adoptado, la columna que ya existe. */
    columna: clave.optional(),
    obligatorio: z.boolean().default(false),
    opciones: z.array(opcionSchema).optional(),
    /** Solo para `calculado`: suma de campos numéricos, o un resumen de una relación. */
    calculo: z
      .union([
        z.object({ suma: z.array(clave).min(1) }),
        z.object({ resumen: resumenSchema }),
      ])
      .optional(),
    visibleLista: z.boolean().default(true),
    /** Si el agente puede leer este campo (cuando el objeto le es visible). */
    visibleAgente: z.boolean().default(true),
    /** `galeria`: cuántas fotos como máximo (por defecto 6). */
    maxArchivos: z.number().int().min(1).max(LIMITES_ARCHIVO.galeria.maxArchivosTope).optional(),
    /** `video` y `documento`: tamaño máximo en MB (video hasta 16, el tope de WhatsApp). */
    maxMb: z.number().positive().max(LIMITES_ARCHIVO.documento.maxMbTope).optional(),
    /**
     * Paso 8 — En un objeto adoptado, el motor crea esta columna si la tabla
     * no la tiene (solo agrega; nunca cambia ni borra columnas). En un objeto
     * propio no hace falta: todas se crean.
     */
    crear: z.boolean().optional(),
    /**
     * Paso 8 — Con qué se completa la columna UNA vez por organización, solo en
     * las filas donde está vacía: un valor fijo, o copiado de otra columna de
     * la misma tabla, opcionalmente con un patrón (expresión regular de
     * Postgres; se toma el primer grupo) y una tabla de equivalencias. Lo que
     * no coincide queda vacío.
     */
    inicial: z
      .union([
        z.object({ valor: z.union([z.string(), z.number(), z.boolean()]) }),
        z.object({
          copiarDe: clave,
          patron: z.string().min(1).max(200).optional(),
          mapa: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        }),
      ])
      .optional(),
  })
  .superRefine((c, ctx) => {
    const conOpciones = c.tipo === "seleccion" || c.tipo === "seleccion_multiple";
    if (conOpciones && !c.opciones?.length) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: un campo de selección necesita opciones` });
    }
    if (!conOpciones && c.opciones) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: solo los campos de selección llevan opciones` });
    }
    if (c.tipo === "calculado" && !c.calculo) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: un campo calculado necesita «calculo»` });
    }
    if (c.tipo !== "calculado" && c.calculo) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: solo los campos calculados llevan «calculo»` });
    }
    if (c.maxArchivos !== undefined && c.tipo !== "galeria") {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: «maxArchivos» es solo para galerías` });
    }
    if (c.maxMb !== undefined && c.tipo !== "video" && c.tipo !== "documento") {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: «maxMb» es solo para video y documento` });
    }
    if (c.tipo === "video" && (c.maxMb ?? 0) > LIMITES_ARCHIVO.video.maxMbTope) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: WhatsApp no acepta videos de más de 16 MB` });
    }
    if (c.inicial && (c.tipo === "calculado" || c.tipo === "seleccion_multiple" || esTipoArchivo(c.tipo))) {
      ctx.addIssue({ code: "custom", message: `«${c.clave}»: este tipo de campo no lleva «inicial»` });
    }
    if (c.inicial && "patron" in c.inicial && c.inicial.patron) {
      try {
        new RegExp(c.inicial.patron);
      } catch {
        ctx.addIssue({ code: "custom", message: `«${c.clave}»: el patrón de «inicial» no es válido` });
      }
    }
  });

const objetoSchema = z.object({
  clave,
  nombre: z.string().min(1),
  nombrePlural: z.string().min(1),
  icono: z.string().min(1).default("box"),
  /** Tabla existente que este objeto describe. Sin esto, el motor usa `obj_<clave>`. */
  adopta: clave.optional(),
  /**
   * Cómo se arma el nombre del registro: un campo, o varios pegados sin
   * separador (piso + tipología = «6B»). Es la clave para buscar, importar y
   * relacionar.
   */
  titulo: z.array(clave).min(1),
  /**
   * Con qué es único el título: solo (por organización) o dentro del registro
   * padre de una relación (la unidad «6B» es única dentro de su edificio).
   */
  tituloUnicoDentroDe: clave.optional(),
  /**
   * Paso 8 — Columna donde el motor guarda el nombre armado (como
   * `departamento.unidad` = «6B»): lo que ya usa esa columna (un índice único,
   * otras pantallas, integraciones) sigue andando. Se reescribe solo cuando
   * cambia un campo del título; mientras tanto, el nombre es lo guardado.
   */
  columnaTitulo: clave.optional(),
  /**
   * Paso 8 — Si aparece en el menú (por defecto, sí). Apagado, sus pantallas
   * siguen andando por enlace: sirve para un hijo que se ve dentro del padre,
   * o mientras un cliente sigue usando una página propia.
   */
  enMenu: z.boolean().default(true),
  /** Si el agente puede leer este objeto. Lo puede cambiar el administrador. */
  visibleAgente: z.boolean().default(false),
  /**
   * Cómo se le presenta el objeto al agente (opcional):
   * - `filtro`: solo se listan los registros cuyo campo vale alguno de estos
   *   valores (las unidades disponibles); los demás solo se cuentan.
   * - `agruparPor`: un campo para agrupar (ambientes) y calcularle `rangos`
   *   (mínimo y máximo de campos numéricos): el agente copia el rango en vez
   *   de hacer la cuenta.
   * - `indicacion`: una línea para el agente sobre este objeto.
   */
  agente: z
    .object({
      filtro: z.record(clave, z.array(z.string()).min(1)).optional(),
      agruparPor: clave.optional(),
      rangos: z.array(clave).optional(),
      indicacion: z.string().max(400).optional(),
    })
    .optional(),
  campos: z.array(campoSchema).min(1),
});

const relacionSchema = z.object({
  clave,
  /** Clave de un objeto, o `oportunidad` (núcleo). */
  desde: clave,
  hacia: clave,
  tipo: z.enum(["uno_a_muchos", "muchos_a_muchos"]),
  /** Cómo se ve la relación desde cada lado. */
  nombreDesde: z.string().min(1),
  nombreHacia: z.string().min(1),
  /** Uno a muchos: la columna en la tabla del lado «hacia». Por defecto `<desde>_id`. */
  columna: clave.optional(),
  /** Muchos a muchos: la tabla intermedia. Por defecto `rel_<clave>`. */
  tabla: clave.optional(),
  /**
   * Muchos a muchos: la tabla intermedia ya existe (como `oportunidad_edificio`
   * en WAR). El motor no la crea; verifica que tenga las columnas.
   */
  adoptaTabla: z.boolean().default(false),
  /** Muchos a muchos: columnas de la tabla intermedia. Por defecto `desde_id` y `hacia_id`. */
  columnaDesde: clave.optional(),
  columnaHacia: clave.optional(),
  /**
   * Muchos a muchos: copia UNA SOLA VEZ los vínculos de una columna que ya
   * existe (como `oportunidad.departamento_id` en WAR). Nunca se repite: si
   * después alguien saca un vínculo, no vuelve.
   */
  sembrarDesde: z
    .object({ tabla: clave, columnaDesde: clave, columnaHacia: clave })
    .optional(),
  obligatoria: z.boolean().default(false),
  /**
   * Muchos a muchos desde la oportunidad: los registros son el «interés» de la
   * oportunidad (las unidades que mira) y se eligen encadenados a lo que la
   * oportunidad ya tiene en el núcleo:
   * - `edificio`: la relación uno a muchos que da el edificio de cada
   *   registro (su lado «desde» adopta `edificio`). Solo se ofrecen los
   *   registros de los edificios de interés; si se saca un edificio, se
   *   sueltan los suyos.
   * - `ambientes`: campo numérico del registro. Solo se ofrecen los de los
   *   ambientes de interés; si se saca uno, se sueltan los suyos.
   * - `filtro`: qué registros se ofrecen, por campo de selección o texto
   *   (`{ "estado": ["disponible"], "tipo": ["departamento"] }`). Los ya
   *   elegidos quedan aunque no pasen.
   *   Los que no tienen ambientes ni pasan el filtro no entran al Valor.
   * - `valor` (+ `moneda`): el Valor de la oportunidad pasa a ser calculado:
   *   el promedio de los elegidos o, sin elegidos, el de los que se ofrecen
   *   para los ambientes de interés.
   */
  interes: z
    .object({
      edificio: clave,
      ambientes: clave.optional(),
      filtro: z.record(clave, z.array(z.string().min(1)).min(1)).optional(),
      valor: clave.optional(),
      moneda: clave.optional(),
    })
    .optional(),
});

/**
 * Regla de etapa: cuando la oportunidad pasa a `etapa`, el campo de los
 * registros vinculados por `relacion` toma `valor` (Reservó → la unidad pasa a
 * Reservado). Con un solo vinculado se aplica sola; con varios, se pregunta
 * cuáles.
 */
const reglaEtapaSchema = z.object({
  clave,
  etapa: clave,
  relacion: clave,
  campo: clave,
  valor: z.union([z.string(), z.number(), z.boolean()]),
});

/**
 * 071 — Cómo se llama la oportunidad en este cliente y qué etapas usa. Las
 * etapas son las del núcleo (`ETAPAS_OPORTUNIDAD`) con otro nombre: así el
 * historial, las estadísticas y las reglas siguen hablando de lo mismo. Las
 * que no se nombran no se ven ni se pueden elegir. Sin este bloque, la
 * oportunidad es la de siempre.
 */
const vocabularioOportunidadSchema = z.object({
  nombre: z.string().trim().min(1).max(40),
  nombrePlural: z.string().trim().min(1).max(40),
  /** Título del grupo del menú donde vive (por defecto, «Ventas»). */
  grupoMenu: z.string().trim().min(1).max(40).optional(),
  /** En el orden en que se muestran. Tiene que estar `recibido`: es donde nace. */
  estados: z
    .array(
      z.object({
        estado: z.enum([
          "recibido",
          "en_charlas",
          "conoce_informacion",
          "visito",
          "reservo",
          "compro",
          "no_calificado",
          "perdido",
        ]),
        nombre: z.string().trim().min(1).max(40),
      })
    )
    .min(2),
  /** Los motivos de cierre que se ofrecen. Sin la lista, los de siempre. */
  motivosCierre: z.array(z.string().trim().min(1).max(80)).min(1).max(40).optional(),
  /**
   * v11 — Los cierres que piden motivo (y lo exigen). Sin la lista, todos lo
   * ofrecen como siempre; con ella, los demás se cierran directo: un
   * consultorio pide el motivo de «No calificado» y no el de «Asiste».
   */
  cierresConMotivo: z
    .array(z.enum(["recibido", "en_charlas", "conoce_informacion", "visito", "reservo", "compro", "no_calificado", "perdido"]))
    .optional(),
  /** Cerrar sola la que no responde (Ajustes → Ventas). Apagado, nunca corre. */
  cierrePorSinRespuesta: z.boolean().default(true),
  /**
   * Cambios 25/11 — El último paso de la barra se llama así y adentro tiene
   * todos los cierres, la ganada también: un restaurante va de Confirmada a
   * «Cierre», y ahí elige Asistió, No vino o Canceló. Sin él, la ganada es un
   * paso más del camino y el cierre abre solo las perdidas.
   */
  pasoDeCierre: z.string().trim().min(1).max(40).optional(),
  /**
   * Cambios 25/11 — Cada contacto nuevo que escribe nace con su oportunidad en
   * `recibido`. Sin esto, la abre la IA al clasificarlo o una persona a mano.
   */
  abrirConCadaLead: z.boolean().default(false),
});

/** 071 — Las pantallas del menú que un cliente puede reordenar, renombrar u ocultar. */
export const PANTALLAS_MENU = [
  // v11 — El día del consultorio (bandera TURNOS): preagendas, chats y turnos de hoy.
  "hoy",
  // Turnera — la lista del día por doctor que comparten la recepción y los consultorios (bandera TURNOS).
  "turnera",
  "inicio",
  "inbox",
  "pipeline",
  "contacts",
  "bookings",
  // 072 — Turnos del día (bandera TURNOS).
  "turnos",
  "oportunidades",
  "tareas",
  "results",
] as const;
export type PantallaMenu = (typeof PANTALLAS_MENU)[number];
/** Las que se pueden apagar: su página deja de existir y su rastro en otras pantallas también. */
export const PANTALLAS_OCULTABLES = ["inicio", "pipeline", "tareas", "bookings"] as const;

/**
 * 071 — El menú de este cliente. `trabajo` arma el grupo Trabajo con esas
 * pantallas, en ese orden (las saca de su grupo de siempre; un grupo que queda
 * vacío no se muestra). `nombres` cambia cómo se llaman. `ocultar` apaga
 * Inicio, el Pipeline de leads, las Tareas o las Citas (cambios 23/11: sus
 * citas siguen en la vista Calendario de Tareas): sin Inicio, se entra a la
 * primera pantalla de Trabajo.
 */
const menuSchema = z.object({
  trabajo: z.array(z.enum(PANTALLAS_MENU)).min(1).max(PANTALLAS_MENU.length).optional(),
  nombres: z.partialRecord(z.enum(PANTALLAS_MENU), z.string().trim().min(1).max(30)).optional(),
  ocultar: z.array(z.enum(PANTALLAS_OCULTABLES)).max(PANTALLAS_OCULTABLES.length).optional(),
  /** v11 — El interruptor de la IA en el menú, para quien gestiona (con «hasta mañana a las 8»). */
  interruptorIa: z.boolean().optional(),
});

/**
 * v11 — Las pestañas de la Bandeja, en orden. Sin `bandeja`, las de siempre
 * (Abiertos y Cerrados). `etiquetas` marca cada chat con «IA derivó», «Pide
 * turno» o «Paciente».
 */
export const PESTANAS_BANDEJA = ["necesitan_respuesta", "derivadas", "todas", "no_leidos", "cerrados"] as const;
export type PestanaBandeja = (typeof PESTANAS_BANDEJA)[number];
const bandejaSchema = z.object({
  pestanas: z.array(z.enum(PESTANAS_BANDEJA)).min(1).max(PESTANAS_BANDEJA.length).optional(),
  etiquetas: z.boolean().optional(),
  /** Quien ve todo arranca viendo los chats de todo el equipo (un consultorio no reparte chats). */
  deTodos: z.boolean().optional(),
});

/**
 * Cambios 23/11, punto 7 — Los bloques del Inicio, en orden. Sin `inicio`, el
 * de siempre. `etapas` es el mini dashboard del encabezado (las abiertas de
 * quien mira por etapa); `tareas`, el widget de la lista continua.
 */
export const BLOQUES_INICIO = [
  "etapas",
  "tareas",
  "tarjetas",
  "derivadas",
  "nuevas",
  "calientes",
  "visitas",
  "tu_dia",
  "ventanas",
  "semana",
] as const;
export type BloqueInicio = (typeof BLOQUES_INICIO)[number];
const inicioSchema = z.object({
  bloques: z.array(z.enum(BLOQUES_INICIO)).min(1).max(BLOQUES_INICIO.length),
});

export const configClienteSchema = z.object({
  /** Versión del formato del archivo. */
  version: z.literal(1),
  cliente: z.string().min(1),
  rubro: z.string().min(1).optional(),
  /** 071 — Nombre, etapas y motivos de la oportunidad (ver arriba). */
  oportunidad: vocabularioOportunidadSchema.optional(),
  /**
   * 071 — Lo inmobiliario del núcleo (edificios, ambientes, tipologías, tipo
   * de oportunidad y tipo de contacto). Un cliente que no vende inmuebles lo
   * apaga y no lo ve en ninguna pantalla.
   */
  inmobiliario: z.boolean().default(true),
  /** 071 — Orden, nombres y pantallas apagadas del menú (ver arriba). */
  menu: menuSchema.optional(),
  /** Cambios 23/11 — Qué bloques muestra el Inicio y en qué orden (ver arriba). */
  inicio: inicioSchema.optional(),
  /** v11 — Las pestañas y etiquetas de la Bandeja (ver arriba). */
  bandeja: bandejaSchema.optional(),
  /** Cambios 25/11 — El panel del chat. `ficha: false` no muestra la ficha (el CRM la sigue leyendo). */
  chat: z
    .object({
      ficha: z.boolean().default(true),
      /**
       * v11 — Cuando una persona del equipo contesta desde el CRM, la IA se
       * apaga en ese chat (se vuelve a prender desde el chat). Sin esto, la
       * IA sigue contestando aunque la conversación la haya tomado alguien.
       */
      pausarIaAlResponder: z.boolean().default(false),
    })
    .optional(),
  /**
   * v11 — Lo que el CRM corrige de lo que manda el agente. `turnoPedido`:
   * con Turnos en Preagenda, el agente avisa «tu cita quedó confirmada» (es
   * fijo en Nea); el CRM lo cambia por este texto ({turno} = día y hora) y
   * pasa la conversación a una persona, que es quien confirma.
   */
  agente: z
    .object({
      turnoPedido: z.string().min(1).max(500).optional(),
      /**
       * Minutos que la IA sigue contestando después de derivar un chat: el
       * paciente suele responder «¿o sea que mañana me escriben?» y quedaba
       * colgado. Cuentan desde el último mensaje; pasados sin mensajes, o
       * apenas contesta una persona, la IA queda en pausa. 0 = se pausa al derivar.
       */
      graciaTrasDerivarMin: z.number().int().min(0).max(60).default(0),
      /**
       * Cómo nombran a cada profesional en los chats («padre» → «Dr. Leandro
       * J. Azize»). Lo usa el lector para saber con quién quedó el turno.
       */
      aliasProfesionales: z.record(z.string().min(1).max(40), z.string().min(1).max(120)).default({}),
      /**
       * Quien ya escribía antes de usar el CRM (su chat trae mensajes de
       * antes de `antesDe`) y no llegó por la web: su consulta toma este
       * origen sola, en vez de quedar «sin origen».
       */
      origenPacienteAnterior: z
        .object({ nombre: z.string().min(1).max(80), antesDe: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
        .optional(),
      /**
       * En qué horario pueden salir los seguimientos de la IA a quien dejó de
       * contestar. El que cae afuera sale cuando abre; `mensaje` reemplaza al
       * texto guardado si para entonces quedó viejo («mañana a las 8»). Sin
       * esto salen a cualquier hora.
       */
      seguimiento: z
        .object({
          desde: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          hasta: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          mensaje: z.string().min(1).max(1000),
          zona: z.string().min(1).default("America/Argentina/Buenos_Aires"),
        })
        .refine((s) => s.desde < s.hasta, "`desde` tiene que ser antes que `hasta`")
        .optional(),
    })
    .optional(),
  objetos: z.array(objetoSchema).default([]),
  relaciones: z.array(relacionSchema).default([]),
  reglasEtapa: z.array(reglaEtapaSchema).default([]),
  /**
   * Paso 7 — el tablero de estadísticas de oportunidades (Resultados): qué
   * bloques se ven, en qué orden, y el «Ver por» con el que arranca
   * (`origen`, `tipo`, `<relación>`, `<relación>.<campo>` o
   * `<relación>.<relación padre>`).
   */
  estadisticas: z
    .object({
      bloques: z.array(z.enum(["embudo", "tiempos", "motivos", "origenes"])).min(1).optional(),
      verPor: z.string().min(1).max(130).optional(),
    })
    .optional(),
});

export type ConfigCliente = z.infer<typeof configClienteSchema>;
export type ObjetoConfig = ConfigCliente["objetos"][number];
export type CampoConfig = ObjetoConfig["campos"][number];
export type RelacionConfig = ConfigCliente["relaciones"][number];
export type ReglaEtapaConfig = ConfigCliente["reglasEtapa"][number];

/** Objetos del núcleo que una relación puede nombrar. */
export const OBJETOS_NUCLEO = ["oportunidad", "contacto"] as const;

/** Tablas del núcleo que el motor nunca crea ni adopta. */
const TABLAS_RESERVADAS = new Set([
  "oportunidad",
  "contact",
  "conversation",
  "message",
  "organization",
  "user",
  "motor_objeto",
  "motor_campo",
  "motor_relacion",
]);

export function tablaDeObjeto(o: Pick<ObjetoConfig, "clave" | "adopta">): string {
  return o.adopta ?? `obj_${o.clave}`;
}

export function columnaDeCampo(c: Pick<CampoConfig, "clave" | "columna">): string {
  return c.columna ?? c.clave;
}

export function columnaDeRelacion(r: Pick<RelacionConfig, "desde" | "columna">): string {
  return r.columna ?? `${r.desde}_id`;
}

export function tablaDeRelacion(r: Pick<RelacionConfig, "clave" | "tabla">): string {
  return r.tabla ?? `rel_${r.clave}`;
}

/** Columnas de la tabla intermedia de una relación muchos a muchos. */
export function columnasDeRelacion(r: Pick<RelacionConfig, "columnaDesde" | "columnaHacia">): {
  desde: string;
  hacia: string;
} {
  return { desde: r.columnaDesde ?? "desde_id", hacia: r.columnaHacia ?? "hacia_id" };
}

/** Etapas de la oportunidad (núcleo, `lib/ventas`): las que una regla puede nombrar. */
export const ETAPAS_OPORTUNIDAD = [
  "recibido",
  "en_charlas",
  "conoce_informacion",
  "visito",
  "reservo",
  "compro",
  "no_calificado",
  "perdido",
] as const;

export type ResultadoConfig =
  | { ok: true; config: ConfigCliente }
  | { ok: false; errores: string[] };

/**
 * Valida un archivo de configuración: forma (Zod) y coherencia entre partes
 * (claves únicas, títulos y cálculos que nombran campos que existen,
 * relaciones entre objetos que existen). Devuelve todos los errores juntos.
 */
export function validarConfig(datos: unknown): ResultadoConfig {
  const parsed = configClienteSchema.safeParse(datos);
  if (!parsed.success) {
    return {
      ok: false,
      errores: parsed.error.issues.map((i) => `${i.path.join(".") || "(raíz)"}: ${i.message}`),
    };
  }
  const config = parsed.data;
  const errores: string[] = [];

  const objetos = new Map<string, ObjetoConfig>();
  const tablas = new Set<string>();
  for (const o of config.objetos) {
    if (objetos.has(o.clave)) errores.push(`objeto «${o.clave}» repetido`);
    if ((OBJETOS_NUCLEO as readonly string[]).includes(o.clave)) {
      errores.push(`objeto «${o.clave}»: es un objeto del núcleo, no se puede redefinir`);
    }
    objetos.set(o.clave, o);
    const tabla = tablaDeObjeto(o);
    if (TABLAS_RESERVADAS.has(tabla)) errores.push(`objeto «${o.clave}»: la tabla «${tabla}» es del núcleo`);
    if (tablas.has(tabla)) errores.push(`objeto «${o.clave}»: la tabla «${tabla}» ya la usa otro objeto`);
    tablas.add(tabla);

    const campos = new Map<string, CampoConfig>();
    const columnas = new Set<string>();
    for (const c of o.campos) {
      if (campos.has(c.clave)) errores.push(`objeto «${o.clave}»: campo «${c.clave}» repetido`);
      campos.set(c.clave, c);
      if (!tieneColumna(c.tipo)) continue;
      const col = columnaDeCampo(c);
      if (["id", "organization_id", "created_at", "updated_at"].includes(col)) {
        errores.push(`objeto «${o.clave}»: la columna «${col}» la maneja el motor`);
      }
      if (columnas.has(col)) errores.push(`objeto «${o.clave}»: la columna «${col}» está repetida`);
      columnas.add(col);
    }

    for (const t of o.titulo) {
      const c = campos.get(t);
      if (!c) errores.push(`objeto «${o.clave}»: el título nombra el campo «${t}», que no existe`);
      else if (!tieneColumna(c.tipo)) errores.push(`objeto «${o.clave}»: el título no puede usar el campo calculado «${t}»`);
      else if (esTipoArchivo(c.tipo)) errores.push(`objeto «${o.clave}»: el título no puede usar el campo de archivos «${t}»`);
    }

    if (o.columnaTitulo) {
      if (columnas.has(o.columnaTitulo)) {
        errores.push(`objeto «${o.clave}»: «columnaTitulo» no puede ser la columna de un campo`);
      }
      if (["id", "organization_id", "created_at", "updated_at"].includes(o.columnaTitulo)) {
        errores.push(`objeto «${o.clave}»: la columna «${o.columnaTitulo}» la maneja el motor`);
      }
    }
    for (const c of o.campos) {
      if (c.inicial && "copiarDe" in c.inicial && c.inicial.copiarDe === columnaDeCampo(c)) {
        errores.push(`objeto «${o.clave}»: «${c.clave}» no puede copiarse de sí mismo`);
      }
      if (c.inicial && !c.crear && o.adopta) {
        errores.push(`objeto «${o.clave}»: «${c.clave}» lleva «inicial» pero no «crear»: solo se completa una columna nueva`);
      }
    }

    if (o.agente) {
      for (const f of Object.keys(o.agente.filtro ?? {})) {
        if (!campos.has(f)) errores.push(`objeto «${o.clave}»: el agente filtra por «${f}», que no existe`);
      }
      if (o.agente.agruparPor && !campos.has(o.agente.agruparPor)) {
        errores.push(`objeto «${o.clave}»: el agente agrupa por «${o.agente.agruparPor}», que no existe`);
      }
      for (const r of o.agente.rangos ?? []) {
        const c = campos.get(r);
        if (!c) errores.push(`objeto «${o.clave}»: el rango «${r}» no es un campo`);
        else if (!["numero", "moneda", "calculado"].includes(c.tipo)) {
          errores.push(`objeto «${o.clave}»: el rango «${r}» no es numérico`);
        }
      }
    }

    for (const c of o.campos) {
      if (c.calculo && "suma" in c.calculo) {
        for (const s of c.calculo.suma) {
          const sumando = campos.get(s);
          if (!sumando) errores.push(`objeto «${o.clave}»: «${c.clave}» suma «${s}», que no existe`);
          else if (sumando.tipo !== "numero" && sumando.tipo !== "moneda") {
            errores.push(`objeto «${o.clave}»: «${c.clave}» suma «${s}», que no es numérico`);
          }
        }
      }
    }
  }

  const existeObjeto = (k: string) => objetos.has(k) || (OBJETOS_NUCLEO as readonly string[]).includes(k);
  const relaciones = new Map<string, RelacionConfig>();
  for (const r of config.relaciones) {
    if (relaciones.has(r.clave)) errores.push(`relación «${r.clave}» repetida`);
    relaciones.set(r.clave, r);
    if (!existeObjeto(r.desde)) errores.push(`relación «${r.clave}»: «${r.desde}» no es un objeto`);
    if (!existeObjeto(r.hacia)) errores.push(`relación «${r.clave}»: «${r.hacia}» no es un objeto`);
    if (r.tipo === "uno_a_muchos" && !objetos.has(r.hacia)) {
      // La columna va en la tabla del lado «muchos»; el núcleo no se toca.
      errores.push(`relación «${r.clave}»: en uno a muchos, el lado «hacia» tiene que ser un objeto del cliente`);
    }
    if (r.tipo === "uno_a_muchos" && r.tabla) errores.push(`relación «${r.clave}»: «tabla» es solo para muchos a muchos`);
    if (r.tipo === "muchos_a_muchos" && r.columna) errores.push(`relación «${r.clave}»: «columna» es solo para uno a muchos`);
    if (r.tipo === "muchos_a_muchos" && TABLAS_RESERVADAS.has(tablaDeRelacion(r))) {
      errores.push(`relación «${r.clave}»: la tabla «${tablaDeRelacion(r)}» es del núcleo`);
    }
    if (r.tipo === "uno_a_muchos" && (r.adoptaTabla || r.columnaDesde || r.columnaHacia || r.sembrarDesde)) {
      errores.push(`relación «${r.clave}»: «adoptaTabla», «columnaDesde», «columnaHacia» y «sembrarDesde» son solo para muchos a muchos`);
    }
    if (r.adoptaTabla && !r.tabla) errores.push(`relación «${r.clave}»: para adoptar una tabla hay que nombrarla en «tabla»`);
    const cols = columnasDeRelacion(r);
    if (r.tipo === "muchos_a_muchos" && cols.desde === cols.hacia) {
      errores.push(`relación «${r.clave}»: «columnaDesde» y «columnaHacia» no pueden ser la misma`);
    }
  }

  // El interés encadenado (edificio → ambientes → registros) y el Valor calculado.
  const conInteres = config.relaciones.filter((r) => r.interes);
  if (conInteres.length > 1) errores.push("solo una relación puede tener «interes»");
  for (const r of conInteres) {
    const i = r.interes!;
    if (r.tipo !== "muchos_a_muchos" || r.desde !== "oportunidad") {
      errores.push(`relación «${r.clave}»: «interes» es solo para muchos a muchos desde la oportunidad`);
      continue;
    }
    const destino = objetos.get(r.hacia);
    if (!destino) continue;
    const padre = relaciones.get(i.edificio);
    if (!padre || padre.tipo !== "uno_a_muchos" || padre.hacia !== r.hacia || objetos.get(padre.desde)?.adopta !== "edificio") {
      errores.push(
        `relación «${r.clave}»: «interes.edificio» tiene que ser una relación uno a muchos desde el objeto que adopta «edificio» hasta «${r.hacia}»`
      );
    }
    const campo = (k: string | undefined) => (k ? destino.campos.find((c) => c.clave === k) : undefined);
    const exigir = (k: string | undefined, nombre: string, tipos: readonly string[]) => {
      if (!k) return;
      const c = campo(k);
      if (!c || !tieneColumna(c.tipo) || !tipos.includes(c.tipo)) {
        errores.push(`relación «${r.clave}»: «interes.${nombre}» tiene que ser un campo de «${r.hacia}» (${tipos.join(" o ")})`);
      }
    };
    exigir(i.ambientes, "ambientes", ["numero"]);
    for (const k of Object.keys(i.filtro ?? {})) exigir(k, `filtro.${k}`, ["seleccion", "texto"]);
    exigir(i.valor, "valor", ["moneda", "numero"]);
    exigir(i.moneda, "moneda", ["texto", "seleccion"]);
    if (i.moneda && !i.valor) errores.push(`relación «${r.clave}»: «interes.moneda» necesita «interes.valor»`);
  }

  const reglas = new Set<string>();
  for (const g of config.reglasEtapa) {
    if (reglas.has(g.clave)) errores.push(`regla «${g.clave}» repetida`);
    reglas.add(g.clave);
    if (!(ETAPAS_OPORTUNIDAD as readonly string[]).includes(g.etapa)) {
      errores.push(`regla «${g.clave}»: «${g.etapa}» no es una etapa de la oportunidad`);
    }
    const r = relaciones.get(g.relacion);
    if (!r || r.tipo !== "muchos_a_muchos" || r.desde !== "oportunidad") {
      errores.push(`regla «${g.clave}»: «${g.relacion}» tiene que ser una relación muchos a muchos desde la oportunidad`);
      continue;
    }
    const campo = objetos.get(r.hacia)?.campos.find((c) => c.clave === g.campo);
    if (!campo || !tieneColumna(campo.tipo)) {
      errores.push(`regla «${g.clave}»: «${g.campo}» no es un campo de «${r.hacia}»`);
    } else if (campo.tipo === "seleccion" && !campo.opciones?.some((o) => o.valor === String(g.valor))) {
      errores.push(`regla «${g.clave}»: «${String(g.valor)}» no es una opción de «${campo.nombre}»`);
    }
  }

  for (const o of config.objetos) {
    if (o.tituloUnicoDentroDe) {
      const r = relaciones.get(o.tituloUnicoDentroDe);
      if (!r || r.tipo !== "uno_a_muchos" || r.hacia !== o.clave) {
        errores.push(
          `objeto «${o.clave}»: «tituloUnicoDentroDe» tiene que ser una relación uno a muchos que llegue a este objeto`
        );
      }
    }
    for (const c of o.campos) {
      if (!c.calculo || !("resumen" in c.calculo)) continue;
      const { relacion, campo, operacion, filtro } = c.calculo.resumen;
      const r = relaciones.get(relacion);
      if (!r || r.desde !== o.clave) {
        errores.push(`objeto «${o.clave}»: «${c.clave}» resume la relación «${relacion}», que no sale de este objeto`);
        continue;
      }
      const hijo = objetos.get(r.hacia);
      if (!hijo) continue;
      const camposHijo = new Map(hijo.campos.map((h) => [h.clave, h] as const));
      if (operacion !== "cantidad") {
        const h = campo ? camposHijo.get(campo) : undefined;
        if (!h) errores.push(`objeto «${o.clave}»: «${c.clave}» resume un campo de «${hijo.clave}» que no existe`);
      }
      for (const f of Object.keys(filtro ?? {})) {
        if (!camposHijo.has(f)) errores.push(`objeto «${o.clave}»: «${c.clave}» filtra por «${f}», que no existe en «${hijo.clave}»`);
      }
    }
  }

  const voc = config.oportunidad;
  if (voc) {
    const vistos = new Set<string>();
    for (const e of voc.estados) {
      if (vistos.has(e.estado)) errores.push(`oportunidad.estados: «${e.estado}» está repetido`);
      vistos.add(e.estado);
    }
    if (!vistos.has("recibido")) {
      errores.push("oportunidad.estados: tiene que estar «recibido» (es donde nace cada una)");
    }
    const motivos = voc.motivosCierre ?? [];
    if (new Set(motivos).size !== motivos.length) errores.push("oportunidad.motivosCierre: hay motivos repetidos");
  }

  const verPor = config.estadisticas?.verPor;
  if (verPor && !["origen", "tipo"].includes(verPor)) {
    const [rel, sub] = verPor.split(".");
    const r = config.relaciones.find((x) => x.clave === rel);
    if (!r || r.tipo !== "muchos_a_muchos" || r.desde !== "oportunidad") {
      errores.push(`estadisticas.verPor «${verPor}»: «${rel}» no es una relación muchos a muchos desde la oportunidad`);
    } else if (sub) {
      const destino = objetos.get(r.hacia);
      const esCampo = destino?.campos.some((c) => c.clave === sub);
      const esPadre = config.relaciones.some((x) => x.clave === sub && x.tipo === "uno_a_muchos" && x.hacia === r.hacia);
      if (!esCampo && !esPadre) {
        errores.push(`estadisticas.verPor «${verPor}»: «${sub}» no es un campo ni un padre de «${r.hacia}»`);
      }
    }
  }

  return errores.length ? { ok: false, errores } : { ok: true, config };
}
