import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { contact, conversation, organization } from "./schema";
import { oportunidad } from "./ventas-tables";

/**
 * 072 — Turnos de consultorio (detrás de la bandera `TURNOS`).
 *
 * El turno ES una oportunidad (con otro nombre por el vocabulario del
 * cliente), como la reserva de 071: estas tablas le agregan el profesional,
 * el tipo de consulta y el horario. La migración se aplica siempre: sin la
 * bandera las tablas quedan vacías y son inertes.
 */

type DiaSemana = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** `{"mon":[{"start":"08:00","end":"15:00"}]}` — hora de PARED del consultorio. */
export type HorarioSemanal = Partial<Record<DiaSemana, { start: string; end: string }[]>>;

/**
 * v11 — Un horario fijo: empieza a `hora` (pared), dura `minutos` y, si
 * `tipos` trae ids, solo admite esos tipos de consulta (vacío = cualquiera).
 */
export type HorarioFijo = { hora: string; minutos: number; tipos: string[] };

/** v11 — Los horarios fijos de cada día. Un día con lista manda sobre las franjas de ese día. */
export type GrillaSemanal = Partial<Record<DiaSemana, HorarioFijo[]>>;

/** Los ajustes del consultorio: una fila por organización. */
export const turnoAjustes = pgTable("turno_ajustes", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** Zona del consultorio: «hoy», el aviso mínimo y las franjas se cuentan acá. */
  zonaHoraria: text("zona_horaria").notNull().default("America/Argentina/Buenos_Aires"),
  /** Hasta cuántos días adelante se da turno (hoy cuenta como el día 0). */
  anticipacionDias: integer("anticipacion_dias").notNull().default(30),
  /** Con cuántos minutos de aviso como mínimo se da un turno. */
  avisoMinutos: integer("aviso_minutos").notNull().default(120),
  /** Cada cuántos minutos puede empezar un turno dentro de una franja. */
  pasoMinutos: integer("paso_minutos").notNull().default(15),
  direccion: text("direccion"),
  comoLlegar: text("como_llegar"),
  /** Texto libre: «Solo particular, con factura para reintegro». */
  coberturas: text("coberturas"),
  /** Texto libre: «De 4 a 90 años». */
  edades: text("edades"),
  politicaCancelacion: text("politica_cancelacion"),
  /** v11 — Los turnos que da el agente quedan en Preagenda hasta que alguien del equipo los confirma. */
  agenteEnPreagenda: boolean("agente_en_preagenda").notNull().default(false),
  /** v11 — Solo se dan turnos hasta el fin del mes siguiente (la disponibilidad se pide mes a mes). */
  hastaMesSiguiente: boolean("hasta_mes_siguiente").notNull().default(false),
  /** v11 — La plantilla de WhatsApp (por nombre) con la que se confirman los turnos de mañana. */
  plantillaConfirmacion: text("plantilla_confirmacion"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Quien atiende. No es un usuario del CRM: el doctor puede no entrar nunca. */
export const turnoProfesional = pgTable(
  "turno_profesional",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Como lo nombra el consultorio: «Dr. Leandro Azize». */
    nombre: text("nombre").notNull(),
    especialidad: text("especialidad"),
    horario: jsonb("horario").$type<HorarioSemanal>().notNull(),
    /** v11 — Cada cuántos minutos empieza un turno con este profesional; null = el del consultorio. */
    pasoMinutos: integer("paso_minutos"),
    /** v11 — Horarios fijos por día; null o un día sin lista = las franjas del horario. */
    grilla: jsonb("grilla").$type<GrillaSemanal>(),
    activo: boolean("activo").notNull().default(true),
    orden: integer("orden").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("turno_profesional_nombre_unico").on(t.organizationId, t.nombre)]
);

/** Un tipo de consulta: Primera consulta, Control. La duración define el turno. */
export const turnoTipo = pgTable(
  "turno_tipo",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    nombre: text("nombre").notNull(),
    duracionMinutos: integer("duracion_minutos").notNull(),
    /** En centavos; null = no se informa. */
    honorarioCentavos: integer("honorario_centavos"),
    /** El que se usa si la ficha no dice el tipo. Uno solo por organización. */
    porDefecto: boolean("por_defecto").notNull().default(false),
    /** Ids de los profesionales que lo dan; vacío = todos. */
    profesionales: jsonb("profesionales").$type<string[]>().notNull().default([]),
    /** v11 — Duración con un profesional en particular (`{id: minutos}`); el resto usa `duracionMinutos`. */
    duraciones: jsonb("duraciones").$type<Record<string, number>>().notNull().default({}),
    /** v11 — El valor con un profesional en particular (`{id: centavos}`); el resto usa `honorarioCentavos`. */
    honorarios: jsonb("honorarios").$type<Record<string, number>>().notNull().default({}),
    orden: integer("orden").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("turno_tipo_nombre_unico").on(t.organizationId, t.nombre)]
);

/** Un rato sin turnos: vacaciones, un congreso, un feriado. Sin profesional, para todos. */
export const turnoBloqueo = pgTable(
  "turno_bloqueo",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    profesionalId: text("profesional_id").references(() => turnoProfesional.id, { onDelete: "cascade" }),
    desde: timestamp("desde").notNull(),
    hasta: timestamp("hasta").notNull(),
    motivo: text("motivo"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("turno_bloqueo_rango_idx").on(t.organizationId, t.desde)]
);

/**
 * El turno: 1 a 1 con su oportunidad. Ocupa horario mientras la oportunidad
 * esté en Turno confirmado (`reservo`) o Asistió (`compro`); Ausente o
 * Canceló lo liberan (la ocupación se calcula, no se guarda).
 */
export const turno = pgTable(
  "turno",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    oportunidadId: text("oportunidad_id")
      .notNull()
      .references(() => oportunidad.id, { onDelete: "cascade" }),
    contactId: text("contact_id")
      .notNull()
      .references(() => contact.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id").references(() => conversation.id, { onDelete: "set null" }),
    profesionalId: text("profesional_id")
      .notNull()
      .references(() => turnoProfesional.id, { onDelete: "restrict" }),
    tipoId: text("tipo_id").references(() => turnoTipo.id, { onDelete: "set null" }),
    /** El nombre del tipo al crear: si después se borra el tipo, el turno sigue diciendo qué fue. */
    tipoNombre: text("tipo_nombre").notNull(),
    /** Instante UTC del inicio. */
    inicio: timestamp("inicio").notNull(),
    /** Capturada al crear: cambiar el tipo después no reescribe el pasado. */
    duracionMinutos: integer("duracion_minutos").notNull(),
    /** A nombre de quién (puede no ser el nombre del contacto). */
    nombre: text("nombre").notNull(),
    /** whatsapp | manual | telefono */
    canal: text("canal").notNull().default("manual"),
    /** Solo administrativas: nunca motivos clínicos (Ley 25.326). */
    notas: text("notas"),
    /** v11 — Va encima de otro turno: no ocupa horario ni lo pide libre. */
    sobreturno: boolean("sobreturno").notNull().default(false),
    /** v11 — Lo que pagó: el valor del tipo con su profesional el día que asistió. */
    importeCentavos: integer("importe_centavos"),
    /** v11 — Cuándo salió la plantilla de confirmación del día anterior (null = no salió). */
    confirmacionEnviadaAt: timestamp("confirmacion_enviada_at", { withTimezone: true }),
    /** Turnera — cómo pagó: efectivo | transferencia (null = sin marcar). */
    medioPago: text("medio_pago"),
    /** Turnera — nota interna de la recepción para el doctor (nunca le llega al paciente). */
    notaInterna: text("nota_interna"),
    notaAt: timestamp("nota_at", { withTimezone: true }),
    /** Turnera — lo que contesta el doctor a esa nota. */
    notaRespuesta: text("nota_respuesta"),
    respuestaAt: timestamp("respuesta_at", { withTimezone: true }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("turno_oportunidad_unica").on(t.oportunidadId),
    index("turno_profesional_inicio_idx").on(t.organizationId, t.profesionalId, t.inicio),
    index("turno_inicio_idx").on(t.organizationId, t.inicio),
    index("turno_contacto_idx").on(t.organizationId, t.contactId),
  ]
);

/**
 * La oferta a una conversación, con a quién y qué tipo: el `offered_slot` de
 * la agenda no sabe de profesionales, y sin saberlo dos doctores libres a la
 * misma hora serían el mismo hueco. Sin fila acá, el cerebro no reserva.
 */
export const turnoOfrecido = pgTable(
  "turno_ofrecido",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversation.id, { onDelete: "cascade" }),
    inicio: timestamp("inicio").notNull(),
    profesionalId: text("profesional_id")
      .notNull()
      .references(() => turnoProfesional.id, { onDelete: "cascade" }),
    tipoId: text("tipo_id")
      .notNull()
      .references(() => turnoTipo.id, { onDelete: "cascade" }),
    /** La etiqueta EXACTA que se le mostró al paciente. */
    etiqueta: text("etiqueta").notNull(),
    ofrecidoAt: timestamp("ofrecido_at").notNull().defaultNow(),
  },
  (t) => [index("turno_ofrecido_conv_idx").on(t.conversationId, t.inicio)]
);
