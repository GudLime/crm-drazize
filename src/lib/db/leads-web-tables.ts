import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import type { EncryptedValue } from "@/lib/crypto";
import { contact, conversation, organization } from "./schema";
import { oportunidad } from "./ventas-tables";

/**
 * 073 — Leads de la web y conversiones para Google Ads (detrás de la bandera
 * `LEADS_WEB`).
 *
 * La web del negocio manda un registro por cada persona que abre WhatsApp (o
 * elige llamar) desde el formulario: de dónde llegó (gclid, campaña, palabra
 * clave) y un código propio. El chat que entra con ese código queda atado al
 * registro, la oportunidad toma el origen y cada etapa que alcanza se guarda
 * como conversión. Google Ads las lee de un archivo (`conversiones.csv`). La
 * migración se aplica siempre: sin la bandera las tablas quedan vacías.
 */

/** Los ajustes de cada negocio: una fila por organización. */
export const leadWebAjustes = pgTable("lead_web_ajustes", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** Va en la dirección que llama la web: `/api/leads-web/<clave>`. No es secreta (está en el sitio), pero sí difícil de adivinar. */
  clave: text("clave").notNull().unique(),
  /** Orígenes del sitio que pueden mandar leads (`https://drazize.com.ar`), uno por línea. */
  sitios: text("sitios").notNull().default(""),
  /** El archivo para Google Ads se publica solo si está encendido. */
  googleActivo: boolean("google_activo").notNull().default(false),
  /** Usuario y contraseña que pide Google Ads para leer el archivo (la contraseña, cifrada). */
  googleUsuario: text("google_usuario").notNull(),
  googleClave: jsonb("google_clave").$type<EncryptedValue>().notNull(),
  /** `{"reservo": {"nombre": "Turno confirmado (CRM)", "activa": true}}` — vacío = los nombres por defecto. */
  conversiones: jsonb("conversiones").$type<Record<string, { nombre?: string; activa?: boolean }>>().notNull().default({}),
  moneda: text("moneda").notNull().default("ARS"),
  /** Suma una fila de prueba al archivo mientras se configura la conexión en Google Ads (pide al menos una fila). */
  filaEjemplo: boolean("fila_ejemplo").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Un registro de la web: una persona que tocó WhatsApp o Llamar en el formulario. */
export const leadWeb = pgTable(
  "lead_web",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** El código que arma la web (AZ-XXXXXX) y viaja en el mensaje. */
    ref: text("ref").notNull(),
    nombre: text("nombre").notNull(),
    apellido: text("apellido").notNull().default(""),
    /** `whatsapp` o `llamada`. */
    canal: text("canal", { enum: ["whatsapp", "llamada"] }).notNull(),
    /** El origen tal como lo calculó el sitio («Anuncio Google», «Directo»...). */
    origenWeb: text("origen_web"),
    /** El origen del CRM que le corresponde (Ajustes → Orígenes). */
    origen: text("origen"),
    boton: text("boton"),
    motivo: text("motivo"),
    gclid: text("gclid"),
    gbraid: text("gbraid"),
    wbraid: text("wbraid"),
    campana: text("campana"),
    palabraClave: text("palabra_clave"),
    gaCid: text("ga_cid"),
    contactId: text("contact_id").references(() => contact.id, { onDelete: "set null" }),
    conversationId: text("conversation_id").references(() => conversation.id, { onDelete: "set null" }),
    oportunidadId: text("oportunidad_id").references(() => oportunidad.id, { onDelete: "set null" }),
    /** Cómo se ató al chat: por el código, por nombre y hora, o a mano al cargar un turno. */
    vinculo: text("vinculo", { enum: ["codigo", "nombre", "manual"] }),
    vinculadoAt: timestamp("vinculado_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lead_web_ref_uq").on(t.organizationId, t.ref),
    index("lead_web_contacto_idx").on(t.organizationId, t.contactId),
    index("lead_web_oportunidad_idx").on(t.organizationId, t.oportunidadId),
    index("lead_web_creado_idx").on(t.organizationId, t.createdAt),
  ]
);

/**
 * Una etapa que alcanzó un lead de la web. Una sola por lead y etapa: Google
 * Ads no puede des-contar una conversión, así que el dedup es de la base.
 */
export const leadWebConversion = pgTable(
  "lead_web_conversion",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    leadWebId: text("lead_web_id")
      .notNull()
      .references(() => leadWeb.id, { onDelete: "cascade" }),
    oportunidadId: text("oportunidad_id").references(() => oportunidad.id, { onDelete: "set null" }),
    /** El estado del núcleo (`recibido`, `visito`, `reservo`...). */
    etapa: text("etapa").notNull(),
    ocurrioAt: timestamp("ocurrio_at").notNull(),
    valorCentavos: integer("valor_centavos"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lead_web_conversion_uq").on(t.organizationId, t.leadWebId, t.etapa),
    index("lead_web_conversion_fecha_idx").on(t.organizationId, t.ocurrioAt),
  ]
);
