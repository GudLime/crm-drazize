import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import {
  canalDeLaWeb,
  clicParaGoogle,
  conversionesConfiguradas,
  elegirLead,
  elegirMensaje,
  esGoogleAds,
  mismoNombreDePila,
  VENTANA_NUMERO_NUEVO_MS,
  VENTANA_SUGERENCIA_MS,
  etapasHasta,
  filaDeEjemplo,
  motivoDelMensaje,
  ETAPAS_GOOGLE,
  clicParaElArchivo,
  horaParaGoogle,
  motivoNoImportable,
  identificadorDeClic,
  nombreDelMensaje,
  normalizar,
  orderIdDe,
  origenesCandidatos,
  origenQueQueda,
  refDelMensaje,
  VIGENCIA_CLIC_DIAS,
  vieneDeLaWeb,
  leadWebEntranteSchema,
  type FilaConversion,
  type LeadWebEntrante,
} from "@/lib/leads-web";
import { honorarioCon } from "@/lib/turnos";
import { ESTADOS_ABIERTOS_LISTA, type EstadoOportunidad } from "@/lib/ventas";
import { nombreEstado } from "@/lib/vocabulario";
import { listarOrigenes } from "@/server/origenes";
import { vocabulario } from "@/server/vocabulario";

/**
 * 073 — Leads de la web: entran desde el sitio, se atan al chat (o al turno
 * que carga la recepción) y dejan una conversión por etapa. Todo lo que se
 * llama desde la ingesta o desde un cambio de etapa es best-effort: nunca
 * frena un mensaje ni un movimiento del embudo.
 */

const DIA = 86_400_000;
/** Cuánto puede tardar la persona en mandar el mensaje que le abrió la web. */
const VENTANA_NOMBRE_MS = 24 * 3_600_000;
const ZONA_POR_DEFECTO = "America/Argentina/Buenos_Aires";

type FilaLead = typeof schema.leadWeb.$inferSelect;
type FilaAjustes = typeof schema.leadWebAjustes.$inferSelect;

/* ------------------------------------------------------------------
 * Ajustes
 * ------------------------------------------------------------------ */

function aleatorio(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

/** La fila de ajustes; la primera vez se crea con clave, usuario y contraseña nuevos. */
export async function ajustesDe(organizationId: string): Promise<FilaAjustes> {
  const db = getDb();
  const [fila] = await db
    .select()
    .from(schema.leadWebAjustes)
    .where(eq(schema.leadWebAjustes.organizationId, organizationId))
    .limit(1);
  if (fila) return fila;
  await db
    .insert(schema.leadWebAjustes)
    .values({
      organizationId,
      clave: aleatorio(18),
      googleUsuario: `google-${aleatorio(4).toLowerCase()}`,
      googleClave: encryptSecret(aleatorio(18)),
    })
    .onConflictDoNothing();
  const [creada] = await db
    .select()
    .from(schema.leadWebAjustes)
    .where(eq(schema.leadWebAjustes.organizationId, organizationId))
    .limit(1);
  return creada!;
}

export async function organizacionDeClave(clave: string): Promise<FilaAjustes | null> {
  const [fila] = await getDb()
    .select()
    .from(schema.leadWebAjustes)
    .where(eq(schema.leadWebAjustes.clave, clave))
    .limit(1);
  return fila ?? null;
}

export function sitiosPermitidos(a: Pick<FilaAjustes, "sitios">): string[] {
  return a.sitios
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
}

export function claveGoogle(a: FilaAjustes): string {
  return decryptSecret(a.googleClave);
}

export async function guardarAjustes(
  organizationId: string,
  input: {
    sitios?: string;
    googleActivo?: boolean;
    conversiones?: Record<string, { nombre?: string; activa?: boolean }>;
    moneda?: string;
    filaEjemplo?: boolean;
    renovarClaveGoogle?: boolean;
  }
): Promise<void> {
  await ajustesDe(organizationId);
  await getDb()
    .update(schema.leadWebAjustes)
    .set({
      ...(input.sitios !== undefined ? { sitios: input.sitios } : {}),
      ...(input.googleActivo !== undefined ? { googleActivo: input.googleActivo } : {}),
      ...(input.conversiones !== undefined ? { conversiones: input.conversiones } : {}),
      ...(input.moneda !== undefined ? { moneda: input.moneda.toUpperCase() } : {}),
      ...(input.filaEjemplo !== undefined ? { filaEjemplo: input.filaEjemplo } : {}),
      ...(input.renovarClaveGoogle ? { googleClave: encryptSecret(aleatorio(18)) } : {}),
      updatedAt: new Date(),
    })
    .where(eq(schema.leadWebAjustes.organizationId, organizationId));
}

export async function conversionesDe(organizationId: string, a?: FilaAjustes) {
  const ajustes = a ?? (await ajustesDe(organizationId));
  const voc = await vocabulario();
  return conversionesConfiguradas(ajustes.conversiones, (e) => nombreEstado(voc, e));
}

/* ------------------------------------------------------------------
 * Entrada desde la web
 * ------------------------------------------------------------------ */

/** El origen del CRM que le toca: el primer candidato que exista en Ajustes → Orígenes. */
async function origenDelCrm(organizationId: string, origenWeb: string | null, hayClic: boolean): Promise<string | null> {
  const existentes = new Map((await listarOrigenes(organizationId)).map((o) => [normalizar(o.nombre), o.nombre]));
  for (const c of origenesCandidatos(origenWeb, hayClic)) {
    const real = existentes.get(normalizar(c));
    if (real) return real;
  }
  return null;
}

/**
 * Guarda lo que manda el sitio. Idempotente por el código: la web usa el mismo
 * para la misma persona en la sesión (si escribe y después llama), así que un
 * segundo envío solo completa lo que faltaba.
 */
export async function registrarLeadWeb(organizationId: string, d: LeadWebEntrante): Promise<"nuevo" | "repetido"> {
  const db = getDb();
  const ref = d.id.trim().toUpperCase();
  const clic = identificadorDeClic(d.click_id);
  const hayClic = Boolean(clic.gclid || clic.gbraid || clic.wbraid);
  const origenWeb = d.origen?.trim() || null;
  const vacioANull = (v: string | undefined) => (v?.trim() ? v.trim() : null);
  const fila = {
    nombre: d.nombre.trim(),
    apellido: (d.apellido ?? "").trim(),
    canal: canalDeLaWeb(d.canal),
    origenWeb,
    origen: await origenDelCrm(organizationId, origenWeb, hayClic),
    boton: vacioANull(d.boton),
    motivo: vacioANull(d.motivo),
    ...clic,
    campana: vacioANull(d.campana),
    palabraClave: vacioANull(d.keyword),
    gaCid: vacioANull(d.ga_cid),
  };
  const insertada = await db
    .insert(schema.leadWeb)
    .values({ id: newId("leadWeb"), organizationId, ref, ...fila })
    .onConflictDoNothing({ target: [schema.leadWeb.organizationId, schema.leadWeb.ref] })
    .returning({ id: schema.leadWeb.id });
  if (insertada[0]) {
    // El celular a veces manda el registro DESPUÉS de abrir WhatsApp: si el
    // mensaje ya entró, se ata ahora. Contexto: si falla, el registro queda.
    try {
      await vincularPendientes(organizationId, { leadId: insertada[0].id });
    } catch (err) {
      console.warn(`[leads-web] no se buscó el chat de ${ref}:`, err instanceof Error ? err.message : err);
    }
    return "nuevo";
  }
  // El mismo código otra vez, ahora con clic de anuncio: gana Google Ads.
  if (hayClic) {
    await db
      .update(schema.leadWeb)
      .set({ ...clic, origenWeb, origen: fila.origen, campana: fila.campana, palabraClave: fila.palabraClave, updatedAt: new Date() })
      .where(
        scoped(
          schema.leadWeb.organizationId,
          organizationId,
          eq(schema.leadWeb.ref, ref),
          isNull(schema.leadWeb.gclid),
          isNull(schema.leadWeb.gbraid),
          isNull(schema.leadWeb.wbraid)
        )
      );
    const lead = await leadPorRef(organizationId, ref);
    if (lead?.contactId) await marcarGoogleAdsDelContacto(organizationId, lead.contactId);
  }
  return "repetido";
}

/* ------------------------------------------------------------------
 * Vínculo con el chat o con el turno
 * ------------------------------------------------------------------ */

async function oportunidadAbiertaDe(organizationId: string, contactId: string) {
  const [op] = await getDb()
    .select()
    .from(schema.oportunidad)
    .where(
      scoped(
        schema.oportunidad.organizationId,
        organizationId,
        eq(schema.oportunidad.contactId, contactId),
        inArray(schema.oportunidad.estado, [...ESTADOS_ABIERTOS_LISTA])
      )
    )
    .orderBy(desc(schema.oportunidad.updatedAt))
    .limit(1);
  return op ?? null;
}

/**
 * Ata el lead al contacto (y a su oportunidad abierta, si tiene): la
 * oportunidad toma el origen si no tenía, y se guardan Recibido y la etapa en
 * la que esté.
 */
async function vincular(
  organizationId: string,
  lead: FilaLead,
  destino: { contactId: string; conversationId?: string | null; oportunidadId?: string | null },
  vinculo: "codigo" | "nombre" | "manual",
  at: Date,
  /** Un registro viejo de la planilla: se ata al contacto, sin tocar la oportunidad de hoy ni sus etapas. */
  historico = false
): Promise<void> {
  const db = getDb();
  if (historico) {
    await db
      .update(schema.leadWeb)
      .set({ contactId: destino.contactId, conversationId: destino.conversationId ?? lead.conversationId, vinculo, vinculadoAt: at, updatedAt: new Date() })
      .where(eq(schema.leadWeb.id, lead.id));
    await marcarGoogleAdsDelContacto(organizationId, destino.contactId);
    return;
  }
  const op = destino.oportunidadId
    ? ((await db
        .select()
        .from(schema.oportunidad)
        .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, destino.oportunidadId)))
        .limit(1))[0] ?? null)
    : await oportunidadAbiertaDe(organizationId, destino.contactId);
  await db
    .update(schema.leadWeb)
    .set({
      contactId: destino.contactId,
      conversationId: destino.conversationId ?? lead.conversationId,
      oportunidadId: op?.id ?? null,
      vinculo,
      vinculadoAt: at,
      updatedAt: new Date(),
    })
    .where(eq(schema.leadWeb.id, lead.id));
  await marcarGoogleAdsDelContacto(organizationId, destino.contactId);
  if (!op) return;
  await aplicarOrigen(organizationId, op.id, op.origen, lead.origen);
  const vinculado = { ...lead, oportunidadId: op.id };
  await guardarConversion(organizationId, vinculado, "recibido", at);
  if (op.estado !== "recibido") await guardarConversion(organizationId, vinculado, op.estado as EstadoOportunidad, at);
}

/** El origen del lead va a la oportunidad si no tenía, o si es Google Ads (gana en un choque). */
async function aplicarOrigen(organizationId: string, oportunidadId: string, actual: string | null, delLead: string | null) {
  const queda = origenQueQueda(actual, delLead);
  if (queda && queda !== actual) {
    await getDb()
      .update(schema.oportunidad)
      .set({ origen: queda })
      .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, oportunidadId)));
  }
}

async function leadPorRef(organizationId: string, ref: string): Promise<FilaLead | null> {
  const [l] = await getDb()
    .select()
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, eq(schema.leadWeb.ref, ref)))
    .limit(1);
  return l ?? null;
}

/**
 * Lo llama la ingesta con cada mensaje que entra. Busca el código de la web;
 * si la persona lo borró, el nombre del «Hola, soy …» entre los leads de
 * WhatsApp de las últimas horas. Si el mensaje es de la web pero no aparece
 * el lead, al menos marca el origen «Página Web».
 */
export async function vincularPorMensaje(input: {
  organizationId: string;
  contactId: string;
  conversationId: string;
  texto: string | null;
  /** El nombre del perfil de WhatsApp, por si el del mensaje no se parece a ninguno. */
  perfil?: string | null;
  at: Date;
}): Promise<"codigo" | "nombre" | "web" | null> {
  const { organizationId, contactId, conversationId, texto, at } = input;
  if (!texto) return null;
  const ref = refDelMensaje(texto);
  const deLaWeb = vieneDeLaWeb(texto);
  if (!ref && !deLaWeb) {
    // Respaldo: borró el mensaje precargado y escribió otra cosa. Si es un
    // número nuevo y hay un solo registro reciente con su nombre de pila, es él.
    return (await porNumeroNuevo(input)) ? "nombre" : null;
  }

  if (ref) {
    const lead = await leadPorRef(organizationId, ref);
    if (lead && !lead.contactId) {
      await vincular(organizationId, lead, { contactId, conversationId }, "codigo", at);
      return "codigo";
    }
    if (lead) return null; // ya estaba atado: el mismo mensaje reenviado o un segundo chat
  }

  // Sin código (la web ya no lo pone en el mensaje): por el nombre del «Hola,
  // soy …» o del perfil de WhatsApp, entre los registros de las últimas 24 h.
  // Si este contacto ya quedó atado a un registro reciente, no busca otro: no
  // le roba el registro a otra persona con el mismo nombre.
  const db = getDb();
  const [yaAtado] = await db
    .select({ id: schema.leadWeb.id })
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.contactId, contactId),
        gte(schema.leadWeb.createdAt, new Date(at.getTime() - VENTANA_NOMBRE_MS))
      )
    )
    .limit(1);
  if (yaAtado) return null;
  const candidatos = await db
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.canal, "whatsapp"),
        isNull(schema.leadWeb.contactId),
        gte(schema.leadWeb.createdAt, new Date(at.getTime() - VENTANA_NOMBRE_MS)),
        lte(schema.leadWeb.createdAt, new Date(at.getTime() + 5 * 60_000))
      )
    );
  const lead = elegirLead(candidatos, {
    nombreMensaje: nombreDelMensaje(texto),
    perfil: input.perfil ?? null,
    motivo: motivoDelMensaje(texto),
    at,
  });
  if (lead) {
    await vincular(organizationId, lead, { contactId, conversationId }, "nombre", at);
    return "nombre";
  }

  // Vino de la web pero no hay registro (bloqueador, la web sin conexión...).
  const op = await oportunidadAbiertaDe(organizationId, contactId);
  if (op && !op.origen) {
    const origen = await origenDelCrm(organizationId, "Directo", false);
    if (origen) await getDb().update(schema.oportunidad).set({ origen }).where(eq(schema.oportunidad.id, op.id));
  }
  return "web";
}

/**
 * Google Ads gana siempre (los honorarios del consultorio se cobran por los
 * pacientes de los anuncios): si el contacto tiene un registro de la web con
 * clic de anuncio, todas sus oportunidades desde ese clic quedan con origen
 * Google Ads, pise lo que pise. Devuelve cuántas cambió.
 */
export async function marcarGoogleAdsDelContacto(organizationId: string, contactId: string): Promise<number> {
  const db = getDb();
  const leads = await db
    .select()
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, eq(schema.leadWeb.contactId, contactId)))
    .orderBy(asc(schema.leadWeb.createdAt));
  const deAnuncio = leads.filter((l) => l.gclid || l.gbraid || l.wbraid || esGoogleAds(l.origen));
  const primero = deAnuncio[0];
  if (!primero) return 0;
  const nombre = deAnuncio.find((l) => esGoogleAds(l.origen))?.origen ?? "Google Ads";
  const cambiadas = await db
    .update(schema.oportunidad)
    .set({ origen: nombre })
    .where(
      scoped(
        schema.oportunidad.organizationId,
        organizationId,
        eq(schema.oportunidad.contactId, contactId),
        // Un día de margen: escribió por su cuenta y a la hora llegó por el anuncio.
        gte(schema.oportunidad.createdAt, new Date(primero.createdAt.getTime() - DIA)),
        or(isNull(schema.oportunidad.origen), ne(schema.oportunidad.origen, nombre))
      )
    )
    .returning({ id: schema.oportunidad.id });
  return cambiadas.length;
}

/** Los contactos que ya tienen un registro de la web, entre estos. */
async function contactosYaAtados(organizationId: string, contactIds: string[]): Promise<Set<string>> {
  if (!contactIds.length) return new Set();
  const filas = await getDb()
    .select({ contactId: schema.leadWeb.contactId })
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, inArray(schema.leadWeb.contactId, contactIds)));
  return new Set(filas.map((f) => f.contactId).filter((c): c is string => Boolean(c)));
}

/**
 * 073 — Regla de respaldo, del lado del chat: el primer mensaje de un número
 * nuevo que no trae el «vengo de la página web». Ata solo si hay un único
 * registro de WhatsApp sin chat, de las 48 h anteriores, con su nombre de
 * pila. Con dos o más, no ata: el panel del chat los muestra para elegir.
 */
async function porNumeroNuevo(input: {
  organizationId: string;
  contactId: string;
  conversationId: string;
  perfil?: string | null;
  at: Date;
}): Promise<boolean> {
  const { organizationId, contactId, conversationId, at } = input;
  if (!input.perfil) return false;
  const db = getDb();
  const [contacto] = await db
    .select({ createdAt: schema.contact.createdAt })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  // Número nuevo: el contacto nació con este mensaje.
  if (!contacto || at.getTime() - contacto.createdAt.getTime() > 10 * 60_000) return false;
  if ((await contactosYaAtados(organizationId, [contactId])).size) return false;
  const leads = await db
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.canal, "whatsapp"),
        isNull(schema.leadWeb.contactId),
        gte(schema.leadWeb.createdAt, new Date(at.getTime() - VENTANA_NUMERO_NUEVO_MS)),
        lte(schema.leadWeb.createdAt, new Date(at.getTime() + 5 * 60_000))
      )
    );
  const mismos = leads.filter((l) => mismoNombreDePila(l.nombre, input.perfil));
  if (mismos.length !== 1) return false;
  await vincular(organizationId, mismos[0]!, { contactId, conversationId }, "nombre", at);
  return true;
}

/**
 * Los registros de la web que podrían ser de este contacto y no se ataron
 * solos (para «¿Es esta persona?» en el panel del chat): de WhatsApp, sin
 * chat, de hasta 48 h antes de su primer mensaje, con su nombre de pila.
 */
export async function candidatosDelContacto(organizationId: string, contactId: string) {
  const db = getDb();
  if ((await contactosYaAtados(organizationId, [contactId])).size) return [];
  const [contacto] = await db
    .select({ name: schema.contact.name })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.id, contactId)))
    .limit(1);
  const [primero] = await db
    .select({ at: schema.message.waTimestamp })
    .from(schema.message)
    .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
    .where(
      and(
        eq(schema.message.organizationId, organizationId),
        eq(schema.conversation.contactId, contactId),
        eq(schema.message.direction, "in")
      )
    )
    .orderBy(asc(schema.message.waTimestamp))
    .limit(1);
  if (!contacto || !primero?.at) return [];
  const leads = await db
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.canal, "whatsapp"),
        isNull(schema.leadWeb.contactId),
        gte(schema.leadWeb.createdAt, new Date(primero.at.getTime() - VENTANA_SUGERENCIA_MS)),
        lte(schema.leadWeb.createdAt, new Date(primero.at.getTime() + 10 * 60_000))
      )
    )
    .orderBy(desc(schema.leadWeb.createdAt));
  return leads
    .filter((l) => mismoNombreDePila(l.nombre, contacto.name))
    .slice(0, 5)
    .map((l) => ({
      id: l.id,
      ref: l.ref,
      nombre: `${l.nombre} ${l.apellido}`.trim(),
      createdAt: l.createdAt.toISOString(),
      conClic: Boolean(l.gclid || l.gbraid || l.wbraid),
      origen: l.origen,
    }));
}

/** «Sí, es esta persona»: la recepción ata a mano un registro de la web al contacto. */
export async function atarAMano(organizationId: string, leadWebId: string, contactId: string): Promise<boolean> {
  const [lead] = await getDb()
    .select()
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, eq(schema.leadWeb.id, leadWebId)))
    .limit(1);
  if (!lead || lead.contactId) return false;
  // Un chat que ya tiene su registro no se ata a otro desde el panel.
  if ((await contactosYaAtados(organizationId, [contactId])).size) return false;
  const op = await oportunidadAbiertaDe(organizationId, contactId);
  await vincular(organizationId, lead, { contactId, oportunidadId: op?.id ?? null }, "manual", new Date());
  return true;
}

/**
 * Ata los registros de WhatsApp de la web que todavía no tienen chat,
 * buscando el «Hola, soy …, vengo de la página web» entre los mensajes que
 * entraron hasta 24 h después (también los de la historia importada). Lo usan
 * el alta de cada registro, la importación de la historia y Ajustes.
 */
export async function vincularPendientes(
  organizationId: string,
  opciones: { leadId?: string; dias?: number; historico?: boolean } = {}
): Promise<Array<{ ref: string; nombre: string; conversationId: string }>> {
  const db = getDb();
  const desde = new Date(Date.now() - (opciones.dias ?? VIGENCIA_CLIC_DIAS) * DIA);
  const pendientes = await db
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.canal, "whatsapp"),
        isNull(schema.leadWeb.contactId),
        opciones.leadId ? eq(schema.leadWeb.id, opciones.leadId) : gte(schema.leadWeb.createdAt, desde)
      )
    )
    .orderBy(asc(schema.leadWeb.createdAt));
  const atados: Array<{ ref: string; nombre: string; conversationId: string }> = [];
  for (const lead of pendientes) {
    const filas = await db
      .select({
        conversationId: schema.message.conversationId,
        contactId: schema.conversation.contactId,
        texto: schema.message.text,
        perfil: schema.contact.name,
        at: schema.message.waTimestamp,
      })
      .from(schema.message)
      .innerJoin(schema.conversation, eq(schema.conversation.id, schema.message.conversationId))
      .innerJoin(schema.contact, eq(schema.contact.id, schema.conversation.contactId))
      .where(
        scoped(
          schema.message.organizationId,
          organizationId,
          eq(schema.message.direction, "in"),
          ilike(schema.message.text, "%vengo de la p_gina web%"),
          gte(schema.message.waTimestamp, new Date(lead.createdAt.getTime() - 10 * 60_000)),
          lte(schema.message.waTimestamp, new Date(lead.createdAt.getTime() + VENTANA_NOMBRE_MS))
        )
      )
      .limit(200);
    if (!filas.length) continue;
    // No le roba el chat a otro registro reciente del mismo contacto.
    const contactos = [...new Set(filas.map((f) => f.contactId))];
    const yaAtados = await db
      .select({ contactId: schema.leadWeb.contactId })
      .from(schema.leadWeb)
      .where(
        scoped(
          schema.leadWeb.organizationId,
          organizationId,
          inArray(schema.leadWeb.contactId, contactos),
          gte(schema.leadWeb.createdAt, new Date(lead.createdAt.getTime() - VENTANA_NOMBRE_MS)),
          lte(schema.leadWeb.createdAt, new Date(lead.createdAt.getTime() + VENTANA_NOMBRE_MS))
        )
      );
    const ocupados = new Set(yaAtados.map((y) => y.contactId));
    const candidatos = filas
      .filter((f) => !ocupados.has(f.contactId) && f.at)
      .map((f) => ({ conversationId: f.conversationId, contactId: f.contactId, texto: f.texto ?? "", perfil: f.perfil, at: f.at! }));
    const elegido = elegirMensaje(lead, candidatos);
    if (!elegido) {
      // Respaldo: un único número nuevo con su nombre de pila, que escribió
      // otra cosa en vez del mensaje precargado. No en lo importado: ahí la
      // fecha del contacto es la de la importación, no la de su mensaje.
      if (opciones.historico) continue;
      const nuevos = await db
        .select({ contactId: schema.contact.id, nombre: schema.contact.name, conversationId: schema.conversation.id, createdAt: schema.contact.createdAt })
        .from(schema.contact)
        .innerJoin(schema.conversation, eq(schema.conversation.contactId, schema.contact.id))
        .where(
          scoped(
            schema.contact.organizationId,
            organizationId,
            gte(schema.contact.createdAt, new Date(lead.createdAt.getTime() - 10 * 60_000)),
            lte(schema.contact.createdAt, new Date(lead.createdAt.getTime() + VENTANA_NUMERO_NUEVO_MS))
          )
        );
      const ocupadosNuevos = await contactosYaAtados(organizationId, nuevos.map((n) => n.contactId));
      const mismos = nuevos.filter((n) => !ocupadosNuevos.has(n.contactId) && mismoNombreDePila(lead.nombre, n.nombre));
      if (mismos.length === 1) {
        const n = mismos[0]!;
        await vincular(organizationId, lead, { contactId: n.contactId, conversationId: n.conversationId }, "nombre", n.createdAt, opciones.historico);
        atados.push({ ref: lead.ref, nombre: `${lead.nombre} ${lead.apellido}`.trim(), conversationId: n.conversationId });
      }
      continue;
    }
    await vincular(organizationId, lead, { contactId: elegido.contactId, conversationId: elegido.conversationId }, "nombre", elegido.at, opciones.historico);
    atados.push({ ref: lead.ref, nombre: `${lead.nombre} ${lead.apellido}`.trim(), conversationId: elegido.conversationId });
  }
  return atados;
}

/** Una fila de la planilla que usaba la recepción antes del CRM. */
export const filaDePlanillaSchema = leadWebEntranteSchema.extend({
  /** Cuándo entró (ISO con zona). */
  fecha: z.string().datetime({ offset: true }),
  /** Hasta qué etapa llegó según la planilla. */
  etapa: z.enum(["recibido", "conoce_informacion", "visito", "reservo", "compro"]),
  /** Valor de Confirmado y de Asiste (centavos), si se sabe. */
  valorCentavos: z.number().int().min(0).nullable().optional(),
});
export type FilaDePlanilla = z.infer<typeof filaDePlanillaSchema>;

/**
 * 073 — Importa los registros de la planilla de la recepción (antes del CRM):
 * guarda cada uno con su fecha, sus etapas como conversiones (Google Ads las
 * lee del archivo si el clic tiene menos de 90 días) y lo ata a su contacto
 * por teléfono o por el «Hola, soy …» de la historia importada. Los códigos
 * que el CRM ya tiene no se tocan. Re-ejecutable.
 */
export async function importarPlanilla(organizationId: string, filas: FilaDePlanilla[]) {
  const db = getDb();
  let nuevos = 0;
  let porTelefono = 0;
  let porNombre = 0;
  for (const f of filas) {
    const ref = f.id.trim().toUpperCase();
    const clic = identificadorDeClic(f.click_id);
    const hayClic = Boolean(clic.gclid || clic.gbraid || clic.wbraid);
    const origenWeb = f.origen?.trim() || null;
    const fecha = new Date(f.fecha);
    const vacioANull = (v: string | undefined) => (v?.trim() ? v.trim() : null);
    const [lead] = await db
      .insert(schema.leadWeb)
      .values({
        id: newId("leadWeb"),
        organizationId,
        ref,
        nombre: f.nombre.trim(),
        apellido: (f.apellido ?? "").trim(),
        canal: canalDeLaWeb(f.canal),
        origenWeb,
        origen: await origenDelCrm(organizationId, origenWeb, hayClic),
        boton: vacioANull(f.boton),
        motivo: vacioANull(f.motivo),
        ...clic,
        campana: vacioANull(f.campana),
        palabraClave: vacioANull(f.keyword),
        gaCid: vacioANull(f.ga_cid),
        createdAt: fecha,
        updatedAt: new Date(),
      })
      .onConflictDoNothing({ target: [schema.leadWeb.organizationId, schema.leadWeb.ref] })
      .returning();
    if (!lead) continue;
    nuevos++;
    for (const e of etapasHasta(f.etapa)) {
      await db
        .insert(schema.leadWebConversion)
        .values({
          id: newId("leadWebConversion"),
          organizationId,
          leadWebId: lead.id,
          oportunidadId: null,
          etapa: e,
          ocurrioAt: fecha,
          valorCentavos: e === "reservo" || e === "compro" ? (f.valorCentavos ?? null) : null,
        })
        .onConflictDoNothing({
          target: [schema.leadWebConversion.organizationId, schema.leadWebConversion.leadWebId, schema.leadWebConversion.etapa],
        });
    }
    // Por teléfono: los últimos 10 dígitos (11 3208-1543 → …1132081543).
    const digitos = (f.telefono ?? "").replace(/\D/g, "");
    if (digitos.length >= 10) {
      const [contacto] = await db
        .select({ id: schema.contact.id })
        .from(schema.contact)
        .where(scoped(schema.contact.organizationId, organizationId, sql`right(regexp_replace(coalesce(${schema.contact.waIdentity}, ''), '[^0-9]', '', 'g'), 10) = ${digitos.slice(-10)}`))
        .limit(1);
      if (contacto) {
        await vincular(organizationId, lead, { contactId: contacto.id }, "manual", fecha, true);
        porTelefono++;
        continue;
      }
    }
    if (lead.canal === "whatsapp") {
      const atados = await vincularPendientes(organizationId, { leadId: lead.id, historico: true });
      if (atados.length) porNombre++;
    }
  }
  return { recibidos: filas.length, nuevos, porTelefono, porNombre };
}

/**
 * Repaso completo (Ajustes → Google Ads): ata los registros pendientes y
 * vuelve a marcar Google Ads en todos los contactos que llegaron por un anuncio.
 */
export async function repasarLeads(organizationId: string) {
  const atados = await vincularPendientes(organizationId);
  const conClic = await getDb()
    .selectDistinct({ contactId: schema.leadWeb.contactId })
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        or(
          sql`${schema.leadWeb.gclid} is not null`,
          sql`${schema.leadWeb.gbraid} is not null`,
          sql`${schema.leadWeb.wbraid} is not null`
        )
      )
    );
  let oportunidades = 0;
  for (const { contactId } of conClic) {
    if (contactId) oportunidades += await marcarGoogleAdsDelContacto(organizationId, contactId);
  }
  const pendientes = await getDb()
    .select({ ref: schema.leadWeb.ref, nombre: schema.leadWeb.nombre, apellido: schema.leadWeb.apellido, createdAt: schema.leadWeb.createdAt, gclid: schema.leadWeb.gclid, gbraid: schema.leadWeb.gbraid, wbraid: schema.leadWeb.wbraid, canal: schema.leadWeb.canal })
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, isNull(schema.leadWeb.contactId)))
    .orderBy(desc(schema.leadWeb.createdAt))
    .limit(100);
  return {
    atados,
    oportunidadesMarcadas: oportunidades,
    sinChat: pendientes.map((p) => ({
      ref: p.ref,
      nombre: `${p.nombre} ${p.apellido}`.trim(),
      canal: p.canal,
      createdAt: p.createdAt.toISOString(),
      conClic: Boolean(p.gclid || p.gbraid || p.wbraid),
    })),
  };
}

/** La recepción eligió, al cargar un turno, la llamada de la web que le corresponde. */
export async function vincularManual(input: {
  organizationId: string;
  leadWebId: string;
  contactId: string;
  oportunidadId: string;
}): Promise<boolean> {
  const [lead] = await getDb()
    .select()
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, input.organizationId, eq(schema.leadWeb.id, input.leadWebId)))
    .limit(1);
  if (!lead || lead.contactId) return false;
  await vincular(input.organizationId, lead, { contactId: input.contactId, oportunidadId: input.oportunidadId }, "manual", new Date());
  return true;
}

/** Las personas que eligieron llamar desde la web y todavía no tienen turno, con ese nombre. */
export async function llamadasSugeridas(organizationId: string, nombre: string, ahora = new Date()) {
  const buscado = normalizar(nombre);
  if (buscado.length < 3) return [];
  const filas = await getDb()
    .select()
    .from(schema.leadWeb)
    .where(
      scoped(
        schema.leadWeb.organizationId,
        organizationId,
        eq(schema.leadWeb.canal, "llamada"),
        isNull(schema.leadWeb.contactId),
        gte(schema.leadWeb.createdAt, new Date(ahora.getTime() - 14 * DIA))
      )
    )
    .orderBy(desc(schema.leadWeb.createdAt))
    .limit(200);
  const palabras = buscado.split(" ");
  return filas
    .filter((f) => {
      const completo = normalizar(`${f.nombre} ${f.apellido}`);
      return completo === buscado || palabras.every((p) => completo.includes(p));
    })
    .slice(0, 5)
    .map(aDto);
}

/* ------------------------------------------------------------------
 * Conversiones
 * ------------------------------------------------------------------ */

async function valorDe(organizationId: string, oportunidadId: string | null, etapa: EstadoOportunidad): Promise<number | null> {
  if (!oportunidadId || (etapa !== "reservo" && etapa !== "compro")) return null;
  const db = getDb();
  const [t] = await db
    .select()
    .from(schema.turno)
    .where(scoped(schema.turno.organizationId, organizationId, eq(schema.turno.oportunidadId, oportunidadId)))
    .limit(1);
  if (!t) return null;
  if (etapa === "compro" && t.importeCentavos) return t.importeCentavos;
  const [tipo] = t.tipoId
    ? await db
        .select()
        .from(schema.turnoTipo)
        .where(scoped(schema.turnoTipo.organizationId, organizationId, eq(schema.turnoTipo.id, t.tipoId)))
        .limit(1)
    : [];
  return tipo ? honorarioCon(tipo, t.profesionalId) : null;
}

/**
 * Guarda la etapa y, si el lead la alcanzó salteando otras, también las
 * anteriores con la misma hora (todo lead en Asiste tiene su Confirmado). Una
 * sola fila por lead y etapa: la que ya existía conserva su hora y su valor,
 * y ninguna se borra aunque el lead retroceda o se cierre como Cancela.
 */
async function guardarConversion(organizationId: string, lead: FilaLead, etapa: EstadoOportunidad, at: Date): Promise<void> {
  for (const e of etapasHasta(etapa)) {
    await getDb()
      .insert(schema.leadWebConversion)
      .values({
        id: newId("leadWebConversion"),
        organizationId,
        leadWebId: lead.id,
        oportunidadId: lead.oportunidadId,
        etapa: e,
        ocurrioAt: at,
        valorCentavos: await valorDe(organizationId, lead.oportunidadId, e),
      })
      .onConflictDoNothing({
        target: [schema.leadWebConversion.organizationId, schema.leadWebConversion.leadWebId, schema.leadWebConversion.etapa],
      });
  }
}

/**
 * Lo llama cada cambio de etapa (y cada oportunidad que nace). Si la
 * oportunidad es de un lead de la web, guarda la etapa. Si el lead estaba
 * atado solo al contacto (escribió antes de que existiera la oportunidad), lo
 * ata ahora. Nunca lanza.
 */
export async function alCambiarEtapa(input: {
  organizationId: string;
  oportunidadId: string;
  contactId: string | null;
  etapa: string;
  at: Date;
}): Promise<void> {
  try {
    // Quien alguna vez entró por un anuncio queda en Google Ads en cada
    // oportunidad nueva (vuelve a pedir turno meses después, por ejemplo).
    if (input.contactId) await marcarGoogleAdsDelContacto(input.organizationId, input.contactId);
    if (!ETAPAS_GOOGLE.includes(input.etapa as EstadoOportunidad)) return;
    const db = getDb();
    const desde = new Date(input.at.getTime() - VIGENCIA_CLIC_DIAS * DIA);
    const [lead] = await db
      .select()
      .from(schema.leadWeb)
      .where(
        scoped(
          schema.leadWeb.organizationId,
          input.organizationId,
          input.contactId
            ? or(
                eq(schema.leadWeb.oportunidadId, input.oportunidadId),
                and(eq(schema.leadWeb.contactId, input.contactId), isNull(schema.leadWeb.oportunidadId), gte(schema.leadWeb.createdAt, desde))
              )
            : eq(schema.leadWeb.oportunidadId, input.oportunidadId)
        )
      )
      .orderBy(desc(schema.leadWeb.createdAt))
      .limit(1);
    if (!lead) return;
    if (!lead.oportunidadId) {
      await db.update(schema.leadWeb).set({ oportunidadId: input.oportunidadId, updatedAt: new Date() }).where(eq(schema.leadWeb.id, lead.id));
      const [op] = await db
        .select({ origen: schema.oportunidad.origen })
        .from(schema.oportunidad)
        .where(scoped(schema.oportunidad.organizationId, input.organizationId, eq(schema.oportunidad.id, input.oportunidadId)))
        .limit(1);
      await aplicarOrigen(input.organizationId, input.oportunidadId, op?.origen ?? null, lead.origen);
      await guardarConversion(input.organizationId, { ...lead, oportunidadId: input.oportunidadId }, "recibido", input.at);
    }
    await guardarConversion(input.organizationId, { ...lead, oportunidadId: input.oportunidadId }, input.etapa as EstadoOportunidad, input.at);
  } catch (err) {
    console.warn("[leads-web] no se guardó la conversión:", err instanceof Error ? err.message : err);
  }
}

/** Las filas del archivo para Google Ads: solo leads con gclid, gbraid o wbraid y clic de los últimos 90 días. */
export async function filasParaGoogle(organizationId: string, ahora = new Date()): Promise<{ filas: FilaConversion[]; zona: string }> {
  const db = getDb();
  const ajustes = await ajustesDe(organizationId);
  const conversiones = await conversionesDe(organizationId, ajustes);
  const desde = new Date(ahora.getTime() - VIGENCIA_CLIC_DIAS * DIA);
  const rows = await db
    .select({ c: schema.leadWebConversion, l: schema.leadWeb })
    .from(schema.leadWebConversion)
    .innerJoin(schema.leadWeb, eq(schema.leadWeb.id, schema.leadWebConversion.leadWebId))
    .where(scoped(schema.leadWebConversion.organizationId, organizationId, gte(schema.leadWeb.createdAt, desde)))
    .orderBy(schema.leadWebConversion.ocurrioAt);
  const [aj] = await db
    .select({ zona: schema.turnoAjustes.zonaHoraria })
    .from(schema.turnoAjustes)
    .where(eq(schema.turnoAjustes.organizationId, organizationId))
    .limit(1);
  const filas: FilaConversion[] = [];
  // Por registro y en el orden de las etapas, para que la hora nunca quede
  // antes de la etapa anterior.
  const ordenadas = [...rows].sort(
    (a, b) => a.l.id.localeCompare(b.l.id) || ETAPAS_GOOGLE.indexOf(a.c.etapa as EstadoOportunidad) - ETAPAS_GOOGLE.indexOf(b.c.etapa as EstadoOportunidad)
  );
  const previaDe = new Map<string, Date>();
  for (const { c, l } of ordenadas) {
    const conf = conversiones[c.etapa as EstadoOportunidad];
    const clic = clicParaElArchivo(l);
    if (!conf?.activa || !clic) continue;
    const hora = horaParaGoogle(c.ocurrioAt, previaDe.get(l.id) ?? null, ahora);
    previaDe.set(l.id, hora);
    filas.push({
      ...clic,
      nombre: conf.nombre,
      ocurrioAt: hora,
      valorCentavos: c.valorCentavos,
      moneda: ajustes.moneda,
      orderId: orderIdDe(l.ref, c.etapa),
    });
  }
  filas.sort((a, b) => a.ocurrioAt.getTime() - b.ocurrioAt.getTime());
  const zona = aj?.zona ?? ZONA_POR_DEFECTO;
  // Mientras se configura la conexión en Google Ads: una fila de prueba al final (no se guarda).
  if (ajustes.filaEjemplo) filas.push(filaDeEjemplo(conversiones.reservo.nombre, zona, ahora));
  return { filas, zona };
}

/* ------------------------------------------------------------------
 * Para las pantallas
 * ------------------------------------------------------------------ */

export type LeadWebDto = {
  id: string;
  ref: string;
  nombre: string;
  canal: "whatsapp" | "llamada";
  origenWeb: string | null;
  origen: string | null;
  boton: string | null;
  motivo: string | null;
  campana: string | null;
  palabraClave: string | null;
  conClic: boolean;
  vinculo: string | null;
  createdAt: string;
};

function aDto(l: FilaLead): LeadWebDto {
  return {
    id: l.id,
    ref: l.ref,
    nombre: `${l.nombre} ${l.apellido}`.trim(),
    canal: l.canal,
    origenWeb: l.origenWeb,
    origen: l.origen,
    boton: l.boton,
    motivo: l.motivo,
    campana: l.campana,
    palabraClave: l.palabraClave,
    conClic: Boolean(l.gclid || l.gbraid || l.wbraid),
    vinculo: l.vinculo,
    createdAt: l.createdAt.toISOString(),
  };
}

/** El lead de la web del contacto (el más nuevo), con las etapas que ya se le pasaron a Google. */
export async function leadDelContacto(organizationId: string, contactId: string) {
  const db = getDb();
  const [l] = await db
    .select()
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, eq(schema.leadWeb.contactId, contactId)))
    .orderBy(desc(schema.leadWeb.createdAt))
    .limit(1);
  if (!l) return null;
  const etapas = await db
    .select({ etapa: schema.leadWebConversion.etapa })
    .from(schema.leadWebConversion)
    .where(scoped(schema.leadWebConversion.organizationId, organizationId, eq(schema.leadWebConversion.leadWebId, l.id)));
  return { ...aDto(l), etapas: etapas.map((e) => e.etapa) };
}

/** Las últimas conversiones, para Ajustes → Google Ads. */
export async function ultimasConversiones(organizationId: string, limite = 15) {
  const voc = await vocabulario();
  const rows = await getDb()
    .select({ c: schema.leadWebConversion, l: schema.leadWeb })
    .from(schema.leadWebConversion)
    .innerJoin(schema.leadWeb, eq(schema.leadWeb.id, schema.leadWebConversion.leadWebId))
    .where(scoped(schema.leadWebConversion.organizationId, organizationId))
    .orderBy(desc(schema.leadWebConversion.ocurrioAt))
    .limit(limite);
  return rows.map(({ c, l }) => ({
    ref: l.ref,
    nombre: `${l.nombre} ${l.apellido}`.trim(),
    etapa: nombreEstado(voc, c.etapa),
    ocurrioAt: c.ocurrioAt.toISOString(),
    valorCentavos: c.valorCentavos,
    conClic: Boolean(clicParaGoogle(l)),
    noImportable: motivoNoImportable(l),
  }));
}

export async function resumenLeads(organizationId: string) {
  const db = getDb();
  const filas = await db
    .select({ contactId: schema.leadWeb.contactId, gclid: schema.leadWeb.gclid, gbraid: schema.leadWeb.gbraid, wbraid: schema.leadWeb.wbraid })
    .from(schema.leadWeb)
    .where(scoped(schema.leadWeb.organizationId, organizationId, gte(schema.leadWeb.createdAt, new Date(Date.now() - 30 * DIA))));
  return {
    ultimos30: filas.length,
    vinculados: filas.filter((f) => f.contactId).length,
    conClic: filas.filter((f) => clicParaGoogle(f)).length,
  };
}
