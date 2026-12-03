import { asc, count, desc, eq, inArray, notInArray, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { unidadesDeOportunidades } from "@/server/motor/interes";
import { completarColumnasDe } from "@/server/motor/sincronizar";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import {
  ESTADOS_ABIERTOS_LISTA,
  MAX_AMBIENTES,
  estaAbierta,
  metrosTotales,
  ordenarTipologiasUnidad,
  resolverInteres,
  VALORES_ESTADO_EDIFICIO,
  VALORES_ESTADO_OPORTUNIDAD,
  VALORES_ESTADO_TAREA,
  VALORES_ESTADO_UNIDAD,
  VALORES_TIPO_OPORTUNIDAD,
  VALORES_TIPO_TAREA,
  VALORES_TIPOLOGIA,
  type EstadoEdificio,
  type EstadoOportunidad,
  type Situacion,
  type EstadoTarea,
  type EstadoUnidad,
  type Tipologia,
  type TipoOportunidad,
  type TipoTarea,
} from "@/lib/ventas";
import { reemplazarInteres } from "@/server/oportunidades";
import {
  cambiarEstadoOportunidad,
  leerAjustesVentas,
  registrarCreada,
  registrarIntento,
} from "@/server/oportunidad-historial";
import { cumpleSilencio, textoSinRespuesta, type AjustesVentas } from "@/lib/ventas-ajustes";
import {
  compararUnidades,
  generarCsvUnidades,
  leerUnidadesCsv,
  type Comparacion,
  type ValoresUnidad,
} from "@/lib/unidades-csv";
import { renderMemoriaAgente } from "@/lib/memoria-agente";
import { NOMBRE_ORIGEN_MAX } from "@/lib/origenes";
import { HEX_COLOR, siguienteColor, VALORES_COLOR_EDIFICIO, type ColorEdificio } from "@/lib/colores-edificio";
import { existeOrigen } from "@/server/origenes";
import { blockStartUtc } from "@/lib/time/calendar";
import { getSettings as ajustesDeAgenda, normalizeWeeklyHours } from "@/server/agenda/settings";
import { revisarCambio, vocabulario } from "@/server/vocabulario";

/**
 * Ventas de la constructora. Las rutas solo autentican y traducen el body;
 * acá se resuelve el interés, se calculan los metros y se exige el tenant.
 */

export class VentasError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

const estadoEdificio = z.enum(
  VALORES_ESTADO_EDIFICIO as [EstadoEdificio, ...EstadoEdificio[]]
);
const estadoUnidad = z.enum(VALORES_ESTADO_UNIDAD as [EstadoUnidad, ...EstadoUnidad[]]);
const tipologia = z.enum(VALORES_TIPOLOGIA as [Tipologia, ...Tipologia[]]);
/** War 0035 — Uno de Ajustes → Orígenes; se valida contra la base al guardar. */
const origen = z.string().trim().min(1).max(NOMBRE_ORIGEN_MAX);
const estadoOportunidad = z.enum(
  VALORES_ESTADO_OPORTUNIDAD as [EstadoOportunidad, ...EstadoOportunidad[]]
);
const tipoOportunidad = z.enum(
  VALORES_TIPO_OPORTUNIDAD as [TipoOportunidad, ...TipoOportunidad[]]
);
/** 071 — Uno de los motivos de esta instancia: se revisa contra el vocabulario al guardar. */
const motivo = z.string().trim().min(1).max(80);
const tipoTarea = z.enum(VALORES_TIPO_TAREA as [TipoTarea, ...TipoTarea[]]);
const estadoTarea = z.enum(VALORES_ESTADO_TAREA as [EstadoTarea, ...EstadoTarea[]]);

const texto = (max: number) => z.string().trim().max(max).nullable().optional();
const metros = z.number().min(0).max(999_999.99).nullable().optional();
const idOpcional = z.string().trim().min(1).max(40).nullable().optional();

export const edificioSchema = z.object({
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(160),
  direccion: texto(400),
  estado: estadoEdificio.optional(),
  /** 0065 — Sí / No. Si no viene: al crear, Sí; al editar, no se cambia. */
  enVenta: z.boolean().optional(),
  /** 0032 — Si no viene, no se cambia. */
  memoriaAgente: z.boolean().optional(),
  notasAgente: texto(4000),
  /** 0072 — v6: el horario de visitas; null = el de la agenda; si no viene, no se cambia. */
  horarioVisitas: z
    .partialRecord(
      z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]),
      z.array(z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) })).max(6)
    )
    .nullable()
    .optional(),
  /** 0045 — Si no viene, no se cambia (al crear, el menos usado). */
  /** Una clave de la paleta o un color propio `#rrggbb`. */
  color: z
    .union([z.enum(VALORES_COLOR_EDIFICIO as [ColorEdificio, ...ColorEdificio[]]), z.string().regex(HEX_COLOR).transform((c) => c.toLowerCase())])
    .optional(),
});

/** Dormitorios, baños…: un entero chico, o nada. */
const cantidad = z.number().int().min(0).max(50).nullable().optional();

export const departamentoSchema = z.object({
  unidad: z.string().trim().min(1, "La unidad es obligatoria").max(40),
  orientacionEdificio: texto(80),
  orientacionGeo: texto(80),
  metrosCubiertos: metros,
  metrosSemicubiertos: metros,
  metrosDescubiertos: metros,
  valorCents: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  moneda: z.string().trim().length(3).nullable().optional(),
  estado: estadoUnidad.optional(),
  tipologia: tipologia.nullable().optional(),
  /** 0047 — La unidad tipo («1A»). Si no viene, no se cambia. */
  tipologiaUnidad: texto(30),
  piso: z.number().int().min(-5).max(200).nullable().optional(),
  dormitorios: cantidad,
  banos: cantidad,
  toilette: cantidad,
  enSuite: cantidad,
  notasAgente: texto(1000),
});

export const oportunidadSchema = z.object({
  nombre: z.string().trim().min(1, "El nombre es obligatorio").max(160),
  origen: origen.nullable().optional(),
  contactId: idOpcional,
  edificioId: idOpcional,
  departamentoId: idOpcional,
  /** 068 — Varios edificios de interés. Si viene, reemplaza los que había. */
  edificioIds: z.array(z.string().min(1)).max(50).optional(),
  /** 0047 — Ambientes de interés. Si viene, reemplaza los que había. */
  ambientes: z.array(z.number().int().min(1).max(MAX_AMBIENTES)).max(MAX_AMBIENTES).optional(),
  /** 0047 — Tipologías de interés (unidades tipo). Si viene, reemplaza las que había. */
  tipologiasUnidad: z.array(z.string().trim().min(1).max(30)).max(30).optional(),
  estado: estadoOportunidad.optional(),
  tipo: tipoOportunidad.nullable().optional(),
  motivoCierre: motivo.nullable().optional(),
  valorCents: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
  moneda: z.string().trim().length(3).nullable().optional(),
});

export const tareaSchema = z.object({
  titulo: z.string().trim().min(1, "El título es obligatorio").max(200),
  tipo: tipoTarea,
  estado: estadoTarea.optional(),
  /** `datetime-local` del navegador, o null si todavía no tiene día. */
  fecha: z.string().trim().max(40).nullable().optional(),
  comentarios: texto(4000),
  contactId: idOpcional,
  oportunidadId: idOpcional,
  /** 0048 — Quién la hace. Si no viene: al crear, quien la crea; al editar, no se cambia. */
  responsableId: idOpcional,
  /** 0058 — Dónde es (visita o reunión). Si no viene, al editar no se cambia. */
  ubicacion: z.string().trim().max(300).nullable().optional(),
  /** 0058 — El edificio de una visita. Si no viene, al editar no se cambia. */
  edificioId: idOpcional,
  /** 0063 — Lo que se le manda (WhatsApp o mail). Si no viene, no se cambia. */
  mensaje: z.string().max(4096).nullable().optional(),
  /** 0063 — El asunto del mail. Si no viene, no se cambia. */
  asunto: z.string().trim().max(300).nullable().optional(),
  /** v9 — El WhatsApp es una plantilla aprobada (con sus valores). Si no viene, no se cambia. */
  waPlantilla: z
    .object({ templateId: z.string().min(1).max(64), variables: z.array(z.string().max(1000)).max(10) })
    .nullable()
    .optional(),
});

export type EdificioDto = {
  id: string;
  nombre: string;
  direccion: string | null;
  estado: EstadoEdificio;
  enVenta: boolean;
  departamentos: number;
  memoriaAgente: boolean;
  notasAgente: string | null;
  /** 0045 — Clave de la paleta (`lib/colores-edificio.ts`), o null. */
  color: string | null;
  /** 0072 — v6: su horario de visitas; null = el de la agenda. */
  horarioVisitas: Partial<Record<string, { start: string; end: string }[]>> | null;
};

/** 0072 — Un horario sin ningún día abierto es lo mismo que no tener horario propio. */
function horarioGuardable(h: z.infer<typeof edificioSchema>["horarioVisitas"]) {
  if (!h) return null;
  const n = normalizeWeeklyHours(h);
  return Object.values(n).some((f) => f && f.length) ? n : null;
}

/** Un edificio en una píldora: nombre y color. */
export type EdificioCorto = { id: string; nombre: string; color: string | null };

export type DepartamentoDto = {
  id: string;
  edificioId: string;
  unidad: string;
  orientacionEdificio: string | null;
  orientacionGeo: string | null;
  metrosCubiertos: number | null;
  metrosSemicubiertos: number | null;
  metrosDescubiertos: number | null;
  metrosTotales: number | null;
  valorCents: number | null;
  moneda: string | null;
  estado: EstadoUnidad;
  tipologia: Tipologia | null;
  /** 0047 — La unidad tipo («1A», «2B»). */
  tipologiaUnidad: string | null;
  piso: number | null;
  dormitorios: number | null;
  banos: number | null;
  toilette: number | null;
  enSuite: number | null;
  notasAgente: string | null;
};

export type OportunidadDto = {
  id: string;
  nombre: string;
  origen: string | null;
  contactId: string | null;
  contactoNombre: string | null;
  /** v4 — Para el buscador de Oportunidades. */
  contactoTelefono?: string | null;
  contactoEmail?: string | null;
  edificioId: string | null;
  edificioNombre: string | null;
  departamentoId: string | null;
  unidad: string | null;
  estado: EstadoOportunidad;
  tipo: TipoOportunidad | null;
  motivoCierre: string | null;
  /** 0050 — Usuario responsable (id), o null. */
  responsableId: string | null;
  /** 0051 — La lleva el agente de IA. */
  responsableIa: boolean;
  /** 0078 — v10: los responsables secundarios (supervisan). */
  secundarioIds: string[];
  valorCents: number | null;
  moneda: string | null;
  /** 068 — Todos los edificios de interés (el `edificioId` de arriba es el principal). */
  edificios: EdificioCorto[];
  /** 0047 — Ambientes de interés (números). */
  ambientes: number[];
  /** 0047 — Tipologías de interés (unidades tipo «1A»). Ya no se muestran: las reemplazan `unidades`. */
  tipologiasUnidad: string[];
  /** 0049 — Unidades de interés (interés encadenado del motor), por nombre. */
  unidades: { id: string; titulo: string }[];
  /** War — último formulario o mensaje del interesado (ISO). Ordena la lista. */
  ultimaInteraccion: string;
  /** War — cuántos formularios de anuncio o portal sumó esta oportunidad. */
  formularios: number;
  /** War — «Sin respuesta · 3 intentos · hace 4 días», o null. */
  sinRespuesta: string | null;
  /** War — cumple el umbral de Ajustes → Ventas en modo «sugerir el cierre». */
  paraCerrar: boolean;
  /** Inicio — cuándo se le escribió por primera vez (ISO), o null. */
  primerContactoAt: string | null;
  createdAt: string;
};

export type TareaDto = {
  id: string;
  titulo: string;
  tipo: TipoTarea;
  estado: EstadoTarea;
  fecha: string | null;
  comentarios: string | null;
  contactId: string | null;
  contactoNombre: string | null;
  oportunidadId: string | null;
  oportunidadNombre: string | null;
  /** El edificio principal de la oportunidad, para su píldora. */
  edificio: EdificioCorto | null;
  /** 0048 — Quién la hace. */
  responsableId: string | null;
  responsableNombre: string | null;
  /** 0058 — Dónde es (visita o reunión), o null. */
  ubicacion: string | null;
  /** 0062 — La creó una persona, la IA al derivar o una plantilla. */
  creadaPor?: "persona" | "ia" | "plantilla";
  /** 0062 — La conversación derivada (tareas de la IA). */
  conversationId?: string | null;
  /** 0063 — Lo que se le manda (WhatsApp o mail) y el asunto del mail. */
  mensaje?: string | null;
  asunto?: string | null;
  /** v9 — La plantilla del WhatsApp (en vez de texto libre), o null. */
  waPlantilla?: { templateId: string; variables: string[] } | null;
  /** 0063 — Cuándo salió, y por qué no pudo salir. */
  enviadaAt?: string | null;
  aviso?: string | null;
};

function oNulo(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.trim();
  return t.length ? t : null;
}

function num(v: number | null | undefined): string | null {
  if (v == null) return null;
  return v.toFixed(2);
}

function deNum(v: string | null): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fechaDe(v: string | null | undefined): Date | null {
  if (v == null || v.trim() === "") return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) {
    throw new VentasError(422, "invalid_body", "La fecha no es válida");
  }
  return d;
}

function esDuplicado(err: unknown): boolean {
  const code =
    (err as { code?: string })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

function aDepartamento(fila: typeof schema.departamento.$inferSelect): DepartamentoDto {
  const metrosCubiertos = deNum(fila.metrosCubiertos);
  const metrosSemicubiertos = deNum(fila.metrosSemicubiertos);
  const metrosDescubiertos = deNum(fila.metrosDescubiertos);
  return {
    id: fila.id,
    edificioId: fila.edificioId,
    unidad: fila.unidad,
    orientacionEdificio: fila.orientacionEdificio,
    orientacionGeo: fila.orientacionGeo,
    metrosCubiertos,
    metrosSemicubiertos,
    metrosDescubiertos,
    metrosTotales: metrosTotales({
      cubiertos: metrosCubiertos,
      semicubiertos: metrosSemicubiertos,
      descubiertos: metrosDescubiertos,
    }),
    valorCents: fila.valorCents,
    moneda: fila.moneda,
    estado: fila.estado,
    tipologia: fila.tipologia,
    tipologiaUnidad: fila.tipologiaUnidad,
    piso: fila.piso,
    dormitorios: fila.dormitorios,
    banos: fila.banos,
    toilette: fila.toilette,
    enSuite: fila.enSuite,
    notasAgente: fila.notasAgente,
  };
}

function valoresDepartamento(datos: z.infer<typeof departamentoSchema>) {
  const valorCents = datos.valorCents ?? null;
  return {
    unidad: datos.unidad.trim(),
    orientacionEdificio: oNulo(datos.orientacionEdificio),
    orientacionGeo: oNulo(datos.orientacionGeo),
    metrosCubiertos: num(datos.metrosCubiertos),
    metrosSemicubiertos: num(datos.metrosSemicubiertos),
    metrosDescubiertos: num(datos.metrosDescubiertos),
    valorCents,
    moneda: valorCents == null ? null : oNulo(datos.moneda),
    estado: datos.estado ?? "disponible",
    tipologia: datos.tipologia ?? null,
    ...(datos.tipologiaUnidad !== undefined ? { tipologiaUnidad: oNulo(datos.tipologiaUnidad) } : {}),
    piso: datos.piso ?? null,
    dormitorios: datos.dormitorios ?? null,
    banos: datos.banos ?? null,
    toilette: datos.toilette ?? null,
    enSuite: datos.enSuite ?? null,
    notasAgente: oNulo(datos.notasAgente),
  } as const;
}

async function exigirEnOrganizacion(
  organizationId: string,
  tabla: "contact" | "oportunidad" | "edificio",
  id: string | null | undefined,
  mensaje: string
): Promise<void> {
  if (!id) return;
  const db = getDb();
  const columna =
    tabla === "contact"
      ? schema.contact
      : tabla === "edificio"
        ? schema.edificio
        : schema.oportunidad;
  const [fila] = await db
    .select({ id: columna.id })
    .from(columna)
    .where(scoped(columna.organizationId, organizationId, eq(columna.id, id)))
    .limit(1);
  if (!fila) throw new VentasError(422, "invalid_body", mensaje);
}

export async function listarEdificios(organizationId: string): Promise<EdificioDto[]> {
  const db = getDb();
  const filas = await db
    .select()
    .from(schema.edificio)
    .where(scoped(schema.edificio.organizationId, organizationId))
    .orderBy(asc(schema.edificio.nombre));
  const conteos = await db
    .select({
      edificioId: schema.departamento.edificioId,
      n: count(),
    })
    .from(schema.departamento)
    .where(scoped(schema.departamento.organizationId, organizationId))
    .groupBy(schema.departamento.edificioId);
  const porEdificio = new Map(conteos.map((c) => [c.edificioId, Number(c.n)]));
  return filas.map((f) => ({
    id: f.id,
    nombre: f.nombre,
    direccion: f.direccion,
    estado: f.estado,
    enVenta: f.enVenta,
    departamentos: porEdificio.get(f.id) ?? 0,
    memoriaAgente: f.memoriaAgente,
    notasAgente: f.notasAgente,
    color: f.color,
    horarioVisitas: f.horarioVisitas ?? null,
  }));
}

export async function obtenerEdificio(
  organizationId: string,
  id: string
): Promise<{ edificio: EdificioDto; departamentos: DepartamentoDto[] }> {
  const db = getDb();
  const [fila] = await db
    .select()
    .from(schema.edificio)
    .where(scoped(schema.edificio.organizationId, organizationId, eq(schema.edificio.id, id)))
    .limit(1);
  if (!fila) throw new VentasError(404, "not_found", "Ese edificio no existe");
  const unidades = await db
    .select()
    .from(schema.departamento)
    .where(
      scoped(
        schema.departamento.organizationId,
        organizationId,
        eq(schema.departamento.edificioId, id)
      )
    )
    .orderBy(asc(schema.departamento.piso), asc(schema.departamento.unidad));
  return {
    edificio: {
      id: fila.id,
      nombre: fila.nombre,
      direccion: fila.direccion,
      estado: fila.estado,
      enVenta: fila.enVenta,
      departamentos: unidades.length,
      memoriaAgente: fila.memoriaAgente,
      notasAgente: fila.notasAgente,
      color: fila.color,
      horarioVisitas: fila.horarioVisitas ?? null,
    },
    departamentos: unidades.map(aDepartamento),
  };
}

export async function crearEdificio(
  organizationId: string,
  datos: z.infer<typeof edificioSchema>
): Promise<EdificioDto> {
  const usados = await getDb()
    .select({ color: schema.edificio.color })
    .from(schema.edificio)
    .where(scoped(schema.edificio.organizationId, organizationId));
  const [fila] = await getDb()
    .insert(schema.edificio)
    .values({
      id: newId("edificio"),
      organizationId,
      nombre: datos.nombre.trim(),
      direccion: oNulo(datos.direccion),
      estado: datos.estado ?? "en_construccion",
      enVenta: datos.enVenta ?? true,
      memoriaAgente: datos.memoriaAgente ?? false,
      notasAgente: oNulo(datos.notasAgente),
      horarioVisitas: horarioGuardable(datos.horarioVisitas),
      color: datos.color ?? siguienteColor(usados.map((u) => u.color)),
    })
    .returning();
  return {
    id: fila!.id,
    nombre: fila!.nombre,
    direccion: fila!.direccion,
    estado: fila!.estado,
    enVenta: fila!.enVenta,
    departamentos: 0,
    memoriaAgente: fila!.memoriaAgente,
    notasAgente: fila!.notasAgente,
    color: fila!.color,
    horarioVisitas: fila!.horarioVisitas ?? null,
  };
}

export async function editarEdificio(
  organizationId: string,
  id: string,
  datos: z.infer<typeof edificioSchema>
): Promise<EdificioDto> {
  const [fila] = await getDb()
    .update(schema.edificio)
    .set({
      nombre: datos.nombre.trim(),
      direccion: oNulo(datos.direccion),
      estado: datos.estado ?? "en_construccion",
      ...(datos.enVenta !== undefined ? { enVenta: datos.enVenta } : {}),
      ...(datos.memoriaAgente !== undefined ? { memoriaAgente: datos.memoriaAgente } : {}),
      ...(datos.notasAgente !== undefined ? { notasAgente: oNulo(datos.notasAgente) } : {}),
      ...(datos.horarioVisitas !== undefined ? { horarioVisitas: horarioGuardable(datos.horarioVisitas) } : {}),
      ...(datos.color !== undefined ? { color: datos.color } : {}),
      updatedAt: new Date(),
    })
    .where(scoped(schema.edificio.organizationId, organizationId, eq(schema.edificio.id, id)))
    .returning();
  if (!fila) throw new VentasError(404, "not_found", "Ese edificio no existe");
  const actual = await obtenerEdificio(organizationId, id);
  return actual.edificio;
}

export async function borrarEdificio(organizationId: string, id: string): Promise<void> {
  const [fila] = await getDb()
    .delete(schema.edificio)
    .where(scoped(schema.edificio.organizationId, organizationId, eq(schema.edificio.id, id)))
    .returning({ id: schema.edificio.id });
  if (!fila) throw new VentasError(404, "not_found", "Ese edificio no existe");
}

export async function crearDepartamento(
  organizationId: string,
  edificioId: string,
  datos: z.infer<typeof departamentoSchema>
): Promise<DepartamentoDto> {
  await exigirEnOrganizacion(organizationId, "edificio", edificioId, "Ese edificio no existe");
  try {
    const [fila] = await getDb()
      .insert(schema.departamento)
      .values({
        id: newId("departamento"),
        organizationId,
        edificioId,
        ...valoresDepartamento(datos),
      })
      .returning();
    // Paso 8 — las columnas que agregó el motor (tipo, ambientes, tipología) no quedan vacías.
    await completarColumnasDe(organizationId, "departamento", [fila!.id]);
    return aDepartamento(fila!);
  } catch (err) {
    if (esDuplicado(err)) {
      throw new VentasError(409, "duplicado", `Ya hay una unidad ${datos.unidad.trim()} en este edificio`);
    }
    throw err;
  }
}

export async function editarDepartamento(
  organizationId: string,
  id: string,
  datos: z.infer<typeof departamentoSchema>
): Promise<DepartamentoDto> {
  try {
    const [fila] = await getDb()
      .update(schema.departamento)
      .set({ ...valoresDepartamento(datos), updatedAt: new Date() })
      .where(
        scoped(schema.departamento.organizationId, organizationId, eq(schema.departamento.id, id))
      )
      .returning();
    if (!fila) throw new VentasError(404, "not_found", "Ese departamento no existe");
    await completarColumnasDe(organizationId, "departamento", [fila.id]);
    return aDepartamento(fila);
  } catch (err) {
    if (err instanceof VentasError) throw err;
    if (esDuplicado(err)) {
      throw new VentasError(409, "duplicado", `Ya hay una unidad ${datos.unidad.trim()} en este edificio`);
    }
    throw err;
  }
}

export async function borrarDepartamento(organizationId: string, id: string): Promise<void> {
  const [fila] = await getDb()
    .delete(schema.departamento)
    .where(scoped(schema.departamento.organizationId, organizationId, eq(schema.departamento.id, id)))
    .returning({ id: schema.departamento.id });
  if (!fila) throw new VentasError(404, "not_found", "Ese departamento no existe");
}

async function interesDe(
  organizationId: string,
  edificioId: string | null | undefined,
  departamentoId: string | null | undefined
) {
  const db = getDb();
  let departamento: { id: string; edificioId: string } | null = null;
  if (departamentoId) {
    const [fila] = await db
      .select({ id: schema.departamento.id, edificioId: schema.departamento.edificioId })
      .from(schema.departamento)
      .where(
        scoped(
          schema.departamento.organizationId,
          organizationId,
          eq(schema.departamento.id, departamentoId)
        )
      )
      .limit(1);
    if (!fila) throw new VentasError(422, "invalid_body", "Ese departamento no existe");
    departamento = fila;
  }
  if (edificioId) {
    await exigirEnOrganizacion(organizationId, "edificio", edificioId, "Ese edificio no existe");
  }
  const resuelto = resolverInteres({ edificioId: edificioId ?? null, departamento });
  if (!resuelto.ok) throw new VentasError(422, "invalid_body", resuelto.error);
  return resuelto;
}

type InteresOportunidad = {
  edificios: EdificioCorto[];
  ambientes: number[];
  tipologiasUnidad: string[];
  unidades: { id: string; titulo: string }[];
};

/** 068 — El interés (edificios y tipologías) de varias oportunidades en dos consultas. */
async function interesDeOportunidades(
  organizationId: string,
  ids: readonly string[]
): Promise<Map<string, InteresOportunidad>> {
  const mapa = new Map<string, InteresOportunidad>();
  for (const id of ids) mapa.set(id, { edificios: [], ambientes: [], tipologiasUnidad: [], unidades: [] });
  if (ids.length === 0) return mapa;
  const db = getDb();
  const [edificios, ambientes, tipologias] = await Promise.all([
    db
      .select({
        oportunidadId: schema.oportunidadEdificio.oportunidadId,
        id: schema.edificio.id,
        nombre: schema.edificio.nombre,
        color: schema.edificio.color,
      })
      .from(schema.oportunidadEdificio)
      .innerJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidadEdificio.edificioId))
      .where(
        scoped(
          schema.oportunidadEdificio.organizationId,
          organizationId,
          inArray(schema.oportunidadEdificio.oportunidadId, [...ids])
        )
      )
      .orderBy(asc(schema.edificio.nombre)),
    db
      .select({
        oportunidadId: schema.oportunidadAmbiente.oportunidadId,
        ambientes: schema.oportunidadAmbiente.ambientes,
      })
      .from(schema.oportunidadAmbiente)
      .where(
        scoped(
          schema.oportunidadAmbiente.organizationId,
          organizationId,
          inArray(schema.oportunidadAmbiente.oportunidadId, [...ids])
        )
      ),
    db
      .select({
        oportunidadId: schema.oportunidadTipologiaUnidad.oportunidadId,
        tipologia: schema.oportunidadTipologiaUnidad.tipologia,
      })
      .from(schema.oportunidadTipologiaUnidad)
      .where(
        scoped(
          schema.oportunidadTipologiaUnidad.organizationId,
          organizationId,
          inArray(schema.oportunidadTipologiaUnidad.oportunidadId, [...ids])
        )
      ),
  ]);
  for (const e of edificios) {
    mapa.get(e.oportunidadId)?.edificios.push({ id: e.id, nombre: e.nombre, color: e.color });
  }
  for (const a of ambientes) mapa.get(a.oportunidadId)?.ambientes.push(a.ambientes);
  for (const t of tipologias) mapa.get(t.oportunidadId)?.tipologiasUnidad.push(t.tipologia);
  for (const v of mapa.values()) {
    v.ambientes.sort((a, b) => a - b);
    v.tipologiasUnidad = ordenarTipologiasUnidad(v.tipologiasUnidad);
  }
  // 0049 — Las unidades de interés (si la configuración tiene interés encadenado).
  const unidades = await unidadesDeOportunidades(organizationId, ids).catch((err: unknown) => {
    console.error("[ventas] no se pudieron leer las unidades de interés", err);
    return new Map<string, { id: string; titulo: string }[]>();
  });
  for (const [id, lista] of unidades) {
    const v = mapa.get(id);
    if (v) v.unidades = lista;
  }
  return mapa;
}

function aOportunidad(
  fila: typeof schema.oportunidad.$inferSelect,
  extra: { contactoNombre: string | null; edificioNombre: string | null; unidad: string | null },
  interes: InteresOportunidad = { edificios: [], ambientes: [], tipologiasUnidad: [], unidades: [] },
  formularios = 0,
  ajustes: AjustesVentas | null = null,
  /** Cambios 25/11 — El conteo de intentos es del cierre por falta de respuesta: sin él, no se muestra. */
  mostrarSinRespuesta = true
): OportunidadDto {
  const abierta = estaAbierta(fila.estado);
  return {
    id: fila.id,
    nombre: fila.nombre,
    origen: fila.origen,
    contactId: fila.contactId,
    contactoNombre: extra.contactoNombre,
    edificioId: fila.edificioId,
    edificioNombre: extra.edificioNombre,
    departamentoId: fila.departamentoId,
    unidad: extra.unidad,
    estado: fila.estado,
    tipo: fila.tipo,
    motivoCierre: fila.motivoCierre,
    responsableId: fila.responsableUserId ?? null,
    responsableIa: fila.responsableIa ?? false,
    secundarioIds: [],
    valorCents: fila.valorCents,
    moneda: fila.moneda,
    edificios: interes.edificios,
    ambientes: interes.ambientes,
    tipologiasUnidad: interes.tipologiasUnidad,
    unidades: interes.unidades,
    ultimaInteraccion: fila.ultimaInteraccion.toISOString(),
    formularios,
    sinRespuesta: abierta && mostrarSinRespuesta ? textoSinRespuesta(fila) : null,
    paraCerrar:
      abierta && ajustes?.sinRespuestaModo === "sugerir" && cumpleSilencio(fila, ajustes, new Date()),
    primerContactoAt: fila.primerContactoAt?.toISOString() ?? null,
    createdAt: fila.createdAt.toISOString(),
  };
}

/** 0078 — v10: los responsables secundarios por oportunidad. */
async function secundariosDeOportunidades(organizationId: string, ids: readonly string[]): Promise<Map<string, string[]>> {
  if (!ids.length) return new Map();
  const filas = await getDb()
    .select({ oportunidadId: schema.oportunidadSecundario.oportunidadId, userId: schema.oportunidadSecundario.userId })
    .from(schema.oportunidadSecundario)
    .where(
      scoped(schema.oportunidadSecundario.organizationId, organizationId, inArray(schema.oportunidadSecundario.oportunidadId, [...ids]))
    )
    .orderBy(asc(schema.oportunidadSecundario.at));
  const out = new Map<string, string[]>();
  for (const f of filas) out.set(f.oportunidadId, [...(out.get(f.oportunidadId) ?? []), f.userId]);
  return out;
}

/** War — Formularios recibidos por oportunidad. */
async function formulariosDeOportunidades(
  organizationId: string,
  ids: readonly string[]
): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const filas = await getDb()
    .select({ oportunidadId: schema.oportunidadLead.oportunidadId, n: count() })
    .from(schema.oportunidadLead)
    .where(
      scoped(
        schema.oportunidadLead.organizationId,
        organizationId,
        inArray(schema.oportunidadLead.oportunidadId, [...ids])
      )
    )
    .groupBy(schema.oportunidadLead.oportunidadId);
  return new Map(filas.map((f) => [f.oportunidadId, Number(f.n)]));
}

export async function listarOportunidades(
  organizationId: string,
  /** Solo las abiertas o solo las cerradas de la lista (`ESTADOS_ABIERTOS_LISTA`); sin esto, todas. */
  situacion?: Situacion,
  /** Visibilidad por rol (`server/acceso.ts`): para el operador, solo las suyas. */
  visibles?: SQL
): Promise<OportunidadDto[]> {
  // Cambios 25/11 — Las abiertas de esta instancia: en un restaurante,
  // Confirmada todavía está abierta (se cierra en el paso de cierre).
  const abiertas = situacion ? (await vocabulario()).abiertosLista : [...ESTADOS_ABIERTOS_LISTA];
  const deSituacion =
    situacion === "abiertas"
      ? inArray(schema.oportunidad.estado, abiertas)
      : situacion === "cerradas"
        ? notInArray(schema.oportunidad.estado, abiertas)
        : undefined;
  const filas = await getDb()
    .select({
      op: schema.oportunidad,
      contactoNombre: schema.contact.name,
      contactoTelefono: schema.contact.phone,
      contactoEmail: schema.contact.email,
      edificioNombre: schema.edificio.nombre,
      unidad: schema.departamento.unidad,
    })
    .from(schema.oportunidad)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.oportunidad.contactId))
    .leftJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidad.edificioId))
    .leftJoin(schema.departamento, eq(schema.departamento.id, schema.oportunidad.departamentoId))
    .where(scoped(schema.oportunidad.organizationId, organizationId, deSituacion, visibles))
    // War: lo que tuvo movimiento del interesado (formulario o WhatsApp) arriba.
    .orderBy(desc(schema.oportunidad.ultimaInteraccion), desc(schema.oportunidad.updatedAt));
  const ids = filas.map((f) => f.op.id);
  const [intereses, formularios, ajustes, voc, secundarios] = await Promise.all([
    interesDeOportunidades(organizationId, ids),
    formulariosDeOportunidades(organizationId, ids),
    leerAjustesVentas(organizationId),
    vocabulario(),
    secundariosDeOportunidades(organizationId, ids),
  ]);
  return filas.map((f) => ({
    ...aOportunidad(
      f.op,
      {
        contactoNombre: f.contactoNombre,
        edificioNombre: f.edificioNombre,
        unidad: f.unidad,
      },
      intereses.get(f.op.id),
      formularios.get(f.op.id) ?? 0,
      ajustes,
      voc.cierrePorSinRespuesta
    ),
    secundarioIds: secundarios.get(f.op.id) ?? [],
    contactoTelefono: f.contactoTelefono,
    contactoEmail: f.contactoEmail,
  }));
}

async function valoresOportunidad(
  organizationId: string,
  datos: z.infer<typeof oportunidadSchema>,
  /** Al editar: el origen que ya tenía, que vale aunque se haya borrado de Ajustes. */
  origenActual: string | null = null
) {
  const origenNuevo = datos.origen && datos.origen !== origenActual;
  if (origenNuevo && !(await existeOrigen(organizationId, datos.origen!))) {
    throw new VentasError(
      422,
      "invalid_body",
      `El origen «${datos.origen}» no existe: agregalo en Configuración → Orígenes`
    );
  }
  await exigirEnOrganizacion(
    organizationId,
    "contact",
    datos.contactId,
    "Ese contacto no existe"
  );
  // 068 — Varios edificios: el principal (`edificio_id`) es el del
  // departamento si hay uno, si no el primero de la lista.
  const lista = datos.edificioIds ?? (datos.edificioId ? [datos.edificioId] : []);
  const interes = await interesDe(organizationId, null, datos.departamentoId);
  const principal = interes.edificioId ?? lista[0] ?? null;
  if (principal && !interes.edificioId) {
    await exigirEnOrganizacion(organizationId, "edificio", principal, "Ese edificio no existe");
  }
  const valorCents = datos.valorCents ?? null;
  return {
    nombre: datos.nombre.trim(),
    origen: datos.origen ?? null,
    contactId: datos.contactId ?? null,
    edificioId: principal,
    departamentoId: interes.departamentoId,
    estado: datos.estado ?? "recibido",
    tipo: datos.tipo ?? null,
    motivoCierre: datos.motivoCierre ?? null,
    valorCents,
    moneda: valorCents == null ? null : oNulo(datos.moneda),
  };
}

export async function oportunidadConNombres(
  organizationId: string,
  id: string
): Promise<OportunidadDto> {
  const [fila] = await getDb()
    .select({
      op: schema.oportunidad,
      contactoNombre: schema.contact.name,
      edificioNombre: schema.edificio.nombre,
      unidad: schema.departamento.unidad,
    })
    .from(schema.oportunidad)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.oportunidad.contactId))
    .leftJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidad.edificioId))
    .leftJoin(schema.departamento, eq(schema.departamento.id, schema.oportunidad.departamentoId))
    .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, id)))
    .limit(1);
  if (!fila) throw new VentasError(404, "not_found", "Esa oportunidad no existe");
  const [intereses, formularios, ajustes, voc, secundarios] = await Promise.all([
    interesDeOportunidades(organizationId, [id]),
    formulariosDeOportunidades(organizationId, [id]),
    leerAjustesVentas(organizationId),
    vocabulario(),
    secundariosDeOportunidades(organizationId, [id]),
  ]);
  const dto = aOportunidad(
    fila.op,
    {
      contactoNombre: fila.contactoNombre,
      edificioNombre: fila.edificioNombre,
      unidad: fila.unidad,
    },
    intereses.get(id),
    formularios.get(id) ?? 0,
    ajustes,
    voc.cierrePorSinRespuesta
  );
  return { ...dto, secundarioIds: secundarios.get(id) ?? [] };
}

/** 068 — El índice único parcial frena una segunda oportunidad abierta. */
function esSegundaAbierta(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "23505"
  );
}

const SEGUNDA_ABIERTA =
  "Ese contacto ya tiene una oportunidad abierta: cerrala (Compró, Perdido o No calificado) antes de abrir otra";

/** 068 — Lo que se guarda como interés: la lista nueva, o el edificio único heredado. */
function interesPedido(datos: z.infer<typeof oportunidadSchema>, principal: string | null) {
  const edificioIds =
    datos.edificioIds ?? (datos.edificioId !== undefined ? (principal ? [principal] : []) : undefined);
  const conPrincipal =
    edificioIds && principal && !edificioIds.includes(principal)
      ? [principal, ...edificioIds]
      : edificioIds;
  return { edificioIds: conPrincipal, ambientes: datos.ambientes, tipologiasUnidad: datos.tipologiasUnidad };
}

export async function crearOportunidad(
  organizationId: string,
  datos: z.infer<typeof oportunidadSchema>,
  /** War — quién la creó, para el historial. */
  userId: string | null = null
): Promise<OportunidadDto> {
  const problema = await revisarCambio(organizationId, null, datos);
  if (problema) throw new VentasError(422, "invalid_body", problema);
  const valores = await valoresOportunidad(organizationId, datos);
  let fila: typeof schema.oportunidad.$inferSelect | undefined;
  try {
    [fila] = await getDb()
      .insert(schema.oportunidad)
      .values({
        id: newId("oportunidad"),
        organizationId,
        ...valores,
        ...(estaAbierta(valores.estado) ? {} : { cerradaAt: new Date() }),
      })
      .returning();
  } catch (err) {
    if (esSegundaAbierta(err)) throw new VentasError(409, "ya_tiene_abierta", SEGUNDA_ABIERTA);
    throw err;
  }
  await registrarCreada(organizationId, fila!, { fuente: "persona", userId });
  await reemplazarInteres(organizationId, fila!.id, interesPedido(datos, valores.edificioId));
  return oportunidadConNombres(organizationId, fila!.id);
}

export async function editarOportunidad(
  organizationId: string,
  id: string,
  datos: z.infer<typeof oportunidadSchema>,
  /** War — quién la editó, para el historial. */
  userId: string | null = null
): Promise<OportunidadDto> {
  const [previa] = await getDb()
    .select({ origen: schema.oportunidad.origen })
    .from(schema.oportunidad)
    .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, id)))
    .limit(1);
  if (!previa) throw new VentasError(404, "not_found", "Esa oportunidad no existe");
  const problema = await revisarCambio(organizationId, id, datos);
  if (problema) throw new VentasError(422, "invalid_body", problema);
  const { estado, motivoCierre, ...valores } = await valoresOportunidad(
    organizationId,
    datos,
    previa.origen
  );
  // El estado (y el motivo de cierre) pasan por el historial.
  await cambiarEstadoOportunidad({
    organizationId,
    oportunidadId: id,
    destino: estado,
    motivoCierre,
    actor: { fuente: "persona", userId },
  });
  let fila: { id: string } | undefined;
  try {
    [fila] = await getDb()
      .update(schema.oportunidad)
      .set({ ...valores, updatedAt: new Date() })
      .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, id)))
      .returning({ id: schema.oportunidad.id });
  } catch (err) {
    if (esSegundaAbierta(err)) throw new VentasError(409, "ya_tiene_abierta", SEGUNDA_ABIERTA);
    throw err;
  }
  if (!fila) throw new VentasError(404, "not_found", "Esa oportunidad no existe");
  await reemplazarInteres(organizationId, id, interesPedido(datos, valores.edificioId));
  return oportunidadConNombres(organizationId, id);
}

export async function borrarOportunidad(organizationId: string, id: string): Promise<void> {
  const [fila] = await getDb()
    .delete(schema.oportunidad)
    .where(scoped(schema.oportunidad.organizationId, organizationId, eq(schema.oportunidad.id, id)))
    .returning({ id: schema.oportunidad.id });
  if (!fila) throw new VentasError(404, "not_found", "Esa oportunidad no existe");
}

function aTarea(
  fila: typeof schema.tareaVenta.$inferSelect,
  extra: {
    contactoNombre: string | null;
    oportunidadNombre: string | null;
    edificioId: string | null;
    edificioNombre: string | null;
    edificioColor: string | null;
    responsableNombre: string | null;
  }
): TareaDto {
  return {
    id: fila.id,
    titulo: fila.titulo,
    tipo: fila.tipo,
    estado: fila.estado,
    fecha: fila.fecha ? fila.fecha.toISOString() : null,
    comentarios: fila.comentarios,
    contactId: fila.contactId,
    contactoNombre: extra.contactoNombre,
    oportunidadId: fila.oportunidadId,
    oportunidadNombre: extra.oportunidadNombre,
    edificio:
      extra.edificioId && extra.edificioNombre
        ? { id: extra.edificioId, nombre: extra.edificioNombre, color: extra.edificioColor }
        : null,
    responsableId: fila.responsableUserId,
    responsableNombre: fila.responsableUserId ? extra.responsableNombre : null,
    ubicacion: fila.ubicacion ?? null,
    creadaPor: fila.creadaPor,
    conversationId: fila.conversationId ?? null,
    mensaje: fila.mensaje ?? null,
    asunto: fila.asunto ?? null,
    waPlantilla: fila.waPlantilla ?? null,
    enviadaAt: fila.enviadaAt?.toISOString() ?? null,
    aviso: fila.aviso ?? null,
  };
}

export async function listarTareas(
  organizationId: string,
  estado?: EstadoTarea,
  /** Visibilidad por rol (`server/acceso.ts`). */
  visibles?: SQL
): Promise<TareaDto[]> {
  const filas = await getDb()
    .select({
      tarea: schema.tareaVenta,
      contactoNombre: schema.contact.name,
      oportunidadNombre: schema.oportunidad.nombre,
      edificioId: schema.edificio.id,
      edificioNombre: schema.edificio.nombre,
      edificioColor: schema.edificio.color,
      responsableNombre: schema.user.name,
    })
    .from(schema.tareaVenta)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.tareaVenta.contactId))
    .leftJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.tareaVenta.oportunidadId))
    .leftJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidad.edificioId))
    .leftJoin(schema.user, eq(schema.user.id, schema.tareaVenta.responsableUserId))
    .where(
      scoped(
        schema.tareaVenta.organizationId,
        organizationId,
        estado ? eq(schema.tareaVenta.estado, estado) : undefined,
        visibles
      )
    )
    .orderBy(asc(schema.tareaVenta.fecha), desc(schema.tareaVenta.createdAt));
  return filas.map((f) =>
    aTarea(f.tarea, f)
  );
}

/**
 * v3 — Una fecha sin zona («2026-11-24T10:00», del formulario) es hora del
 * NEGOCIO, no del servidor (que corre en UTC): antes quedaba 3 h corrida.
 */
async function fechaDeTarea(organizationId: string, v: string | null | undefined): Promise<Date | null> {
  const m = v?.trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?$/);
  if (!m) return fechaDe(v);
  const { timezone } = await ajustesDeAgenda(organizationId);
  const utc = blockStartUtc(m[1]!, m[2]!, timezone);
  if (!utc) throw new VentasError(422, "invalid_body", "La fecha no es válida");
  return new Date(utc);
}

async function valoresTarea(organizationId: string, datos: z.infer<typeof tareaSchema>) {
  await exigirEnOrganizacion(organizationId, "contact", datos.contactId, "Ese contacto no existe");
  await exigirEnOrganizacion(
    organizationId,
    "oportunidad",
    datos.oportunidadId,
    "Esa oportunidad no existe"
  );
  await exigirEnOrganizacion(organizationId, "edificio", datos.edificioId, "Ese edificio no existe");
  // v3 — Solo un WhatsApp o un mail se programa, y con día y hora.
  if (datos.estado === "programado") {
    if (datos.tipo !== "mensaje" && datos.tipo !== "correo") {
      throw new VentasError(422, "invalid_body", "Solo un WhatsApp o un mail se puede programar");
    }
    if (!fechaDe(datos.fecha)) throw new VentasError(422, "invalid_body", "Para programarlo elegí el día y la hora");
  }
  const fecha = await fechaDeTarea(organizationId, datos.fecha);
  return {
    titulo: datos.titulo.trim(),
    tipo: datos.tipo,
    estado: datos.estado ?? "realizar",
    fecha,
    comentarios: oNulo(datos.comentarios),
    contactId: datos.contactId ?? null,
    oportunidadId: datos.oportunidadId ?? null,
    ...(datos.ubicacion !== undefined ? { ubicacion: oNulo(datos.ubicacion) } : {}),
    ...(datos.edificioId !== undefined ? { edificioId: datos.edificioId ?? null } : {}),
    ...(datos.mensaje !== undefined ? { mensaje: oNulo(datos.mensaje) } : {}),
    ...(datos.asunto !== undefined ? { asunto: oNulo(datos.asunto) } : {}),
    ...(datos.waPlantilla !== undefined ? { waPlantilla: datos.waPlantilla } : {}),
  };
}

async function tareaConNombres(organizationId: string, id: string): Promise<TareaDto> {
  const [fila] = await getDb()
    .select({
      tarea: schema.tareaVenta,
      contactoNombre: schema.contact.name,
      oportunidadNombre: schema.oportunidad.nombre,
      edificioId: schema.edificio.id,
      edificioNombre: schema.edificio.nombre,
      edificioColor: schema.edificio.color,
      responsableNombre: schema.user.name,
    })
    .from(schema.tareaVenta)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.tareaVenta.contactId))
    .leftJoin(schema.oportunidad, eq(schema.oportunidad.id, schema.tareaVenta.oportunidadId))
    .leftJoin(schema.edificio, eq(schema.edificio.id, schema.oportunidad.edificioId))
    .leftJoin(schema.user, eq(schema.user.id, schema.tareaVenta.responsableUserId))
    .where(scoped(schema.tareaVenta.organizationId, organizationId, eq(schema.tareaVenta.id, id)))
    .limit(1);
  if (!fila) throw new VentasError(404, "not_found", "Esa tarea no existe");
  return aTarea(fila.tarea, fila);
}

/**
 * War — Una tarea marcada «No responde» (llamé y no atendió, le escribí por
 * otro lado) es un intento sin respuesta para su oportunidad.
 */
async function intentoDeTarea(
  organizationId: string,
  valores: { tipo: string; fecha: Date | null; contactId: string | null; oportunidadId: string | null },
  userId: string | null
): Promise<void> {
  let contactId = valores.contactId;
  if (!contactId && valores.oportunidadId) {
    const [op] = await getDb()
      .select({ contactId: schema.oportunidad.contactId })
      .from(schema.oportunidad)
      .where(eq(schema.oportunidad.id, valores.oportunidadId))
      .limit(1);
    contactId = op?.contactId ?? null;
  }
  if (!contactId) return;
  const ahora = new Date();
  const at = valores.fecha && valores.fecha <= ahora ? valores.fecha : ahora;
  await registrarIntento({
    organizationId,
    contactId,
    at,
    canal: valores.tipo,
    fuente: "persona",
    userId,
  });
}

/** v9 — El comienzo del minuto en curso (lo anterior ya pasó). */
export function inicioDelMinuto(ms: number): number {
  return Math.floor(ms / 60_000) * 60_000;
}

export async function crearTarea(
  organizationId: string,
  datos: z.infer<typeof tareaSchema>,
  userId: string | null = null
): Promise<TareaDto> {
  const valores = await valoresTarea(organizationId, datos);
  // v8 — Una tarea que se carga con fecha pasada ya ocurrió: queda hecha
  // («Listo»; una visita o reunión pasa a cita en «Vino»). Un WhatsApp
  // programado en el pasado no se manda. v9 — El pasado termina antes del
  // minuto actual: una tarea a esta misma hora queda pendiente.
  if (
    valores.fecha &&
    valores.fecha.getTime() < inicioDelMinuto(Date.now()) &&
    (valores.estado === "realizar" || valores.estado === "programado")
  ) {
    valores.estado = "listo";
  }
  const responsableUserId = datos.responsableId !== undefined ? datos.responsableId : userId;
  await exigirMiembro(organizationId, responsableUserId);
  const [fila] = await getDb()
    .insert(schema.tareaVenta)
    .values({ id: newId("tareaVenta"), organizationId, ...valores, responsableUserId })
    .returning({ id: schema.tareaVenta.id });
  if (valores.estado === "no_responde") await intentoDeTarea(organizationId, valores, userId);
  return tareaConNombres(organizationId, fila!.id);
}

export async function editarTarea(
  organizationId: string,
  id: string,
  datos: z.infer<typeof tareaSchema>,
  userId: string | null = null
): Promise<TareaDto> {
  const valores = await valoresTarea(organizationId, datos);
  const [antes] = await getDb()
    .select({ estado: schema.tareaVenta.estado })
    .from(schema.tareaVenta)
    .where(scoped(schema.tareaVenta.organizationId, organizationId, eq(schema.tareaVenta.id, id)))
    .limit(1);
  if (datos.responsableId !== undefined) await exigirMiembro(organizationId, datos.responsableId);
  const [fila] = await getDb()
    .update(schema.tareaVenta)
    .set({
      ...valores,
      ...(datos.responsableId !== undefined ? { responsableUserId: datos.responsableId } : {}),
      updatedAt: new Date(),
    })
    .where(scoped(schema.tareaVenta.organizationId, organizationId, eq(schema.tareaVenta.id, id)))
    .returning({ id: schema.tareaVenta.id });
  if (!fila) throw new VentasError(404, "not_found", "Esa tarea no existe");
  if (valores.estado === "no_responde" && antes?.estado !== "no_responde") {
    await intentoDeTarea(organizationId, valores, userId);
  }
  return tareaConNombres(organizationId, id);
}

/** 0048 — El responsable tiene que ser del equipo de la organización. */
async function exigirMiembro(organizationId: string, userId: string | null | undefined): Promise<void> {
  if (!userId) return;
  const [m] = await getDb()
    .select({ id: schema.member.id })
    .from(schema.member)
    .where(scoped(schema.member.organizationId, organizationId, eq(schema.member.userId, userId)))
    .limit(1);
  if (!m) throw new VentasError(422, "invalid_body", "Esa persona no es del equipo");
}

/** El equipo de la organización: para elegir responsables. */
export async function listarEquipo(organizationId: string): Promise<{ userId: string; nombre: string }[]> {
  const filas = await getDb()
    .select({ userId: schema.user.id, nombre: schema.user.name })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(scoped(schema.member.organizationId, organizationId));
  return filas.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export async function borrarTarea(organizationId: string, id: string): Promise<void> {
  const [fila] = await getDb()
    .delete(schema.tareaVenta)
    .where(scoped(schema.tareaVenta.organizationId, organizationId, eq(schema.tareaVenta.id, id)))
    .returning({ id: schema.tareaVenta.id });
  if (!fila) throw new VentasError(404, "not_found", "Esa tarea no existe");
}

export function esEstadoTarea(v: string | null): v is EstadoTarea {
  return !!v && (VALORES_ESTADO_TAREA as readonly string[]).includes(v);
}

/* ============================================================
 * Lista de precios en CSV (importar / exportar unidades)
 * ============================================================ */

export type ImportacionUnidades = Comparacion & {
  /** Solo al aplicar: lo que se escribió. */
  aplicado?: { creadas: number; modificadas: number };
  moneda: string;
};

/** Pasa los valores leídos del CSV a columnas de la tabla. Solo lo que vino. */
function columnasDesdeCsv(v: ValoresUnidad, moneda: string) {
  const set: Partial<typeof schema.departamento.$inferInsert> = {};
  if (v.piso !== undefined) set.piso = v.piso;
  if (v.tipologia !== undefined) set.tipologia = v.tipologia;
  if (v.metrosCubiertos !== undefined) set.metrosCubiertos = num(v.metrosCubiertos);
  if (v.metrosSemicubiertos !== undefined) set.metrosSemicubiertos = num(v.metrosSemicubiertos);
  if (v.metrosDescubiertos !== undefined) set.metrosDescubiertos = num(v.metrosDescubiertos);
  if (v.valorCents !== undefined) {
    set.valorCents = v.valorCents;
    set.moneda = v.valorCents == null ? null : moneda;
  }
  if (v.estado !== undefined) set.estado = v.estado;
  if (v.dormitorios !== undefined) set.dormitorios = v.dormitorios;
  if (v.banos !== undefined) set.banos = v.banos;
  if (v.toilette !== undefined) set.toilette = v.toilette;
  if (v.enSuite !== undefined) set.enSuite = v.enSuite;
  return set;
}

/**
 * Lee la lista de precios y la compara con las unidades del edificio. Con
 * `aplicar`, además crea las nuevas y actualiza las que cambiaron, todo en una
 * transacción. El servidor recalcula siempre desde el CSV: nunca aplica una
 * vista previa que mandó el navegador. Las filas con error se saltean; las
 * unidades que no vienen en el archivo no se tocan.
 */
export async function importarUnidadesCsv(input: {
  organizationId: string;
  edificioId: string;
  csv: string;
  /** La moneda del negocio, si el archivo no dice USD. */
  monedaNegocio: string;
  aplicar: boolean;
}): Promise<ImportacionUnidades> {
  const { organizationId, edificioId } = input;
  const { departamentos } = await obtenerEdificio(organizationId, edificioId);
  const lectura = leerUnidadesCsv(input.csv);
  const comparacion = compararUnidades(departamentos, lectura);
  const moneda = lectura.monedaDetectada ?? input.monedaNegocio;
  if (!input.aplicar) return { ...comparacion, moneda };

  const tocadas: string[] = comparacion.modificadas.map((m) => m.id);
  await getDb().transaction(async (tx) => {
    if (comparacion.nuevas.length) {
      await tx.insert(schema.departamento).values(
        comparacion.nuevas.map((n) => ({
          id: (() => {
            const nuevo = newId("departamento");
            tocadas.push(nuevo);
            return nuevo;
          })(),
          organizationId,
          edificioId,
          unidad: n.unidad,
          estado: "disponible" as const,
          ...columnasDesdeCsv(n.valores, moneda),
        }))
      );
    }
    for (const m of comparacion.modificadas) {
      await tx
        .update(schema.departamento)
        .set({ ...columnasDesdeCsv(m.valores, moneda), updatedAt: new Date() })
        .where(
          scoped(
            schema.departamento.organizationId,
            organizationId,
            eq(schema.departamento.id, m.id)
          )
        );
    }
  });
  await completarColumnasDe(organizationId, "departamento", tocadas);
  return {
    ...comparacion,
    moneda,
    aplicado: { creadas: comparacion.nuevas.length, modificadas: comparacion.modificadas.length },
  };
}

/** La lista del edificio como CSV (mismas columnas que lee el importador). */
export async function exportarUnidadesCsv(
  organizationId: string,
  edificioId: string
): Promise<{ nombre: string; csv: string }> {
  const { edificio, departamentos } = await obtenerEdificio(organizationId, edificioId);
  return { nombre: edificio.nombre, csv: generarCsvUnidades(departamentos) };
}

/* ============================================================
 * Memoria del agente (edificios con el interruptor prendido)
 * ============================================================ */

/**
 * Los edificios con «Memoria del agente» prendido, en texto, para sumarlos al
 * conocimiento del cerebro y del juez del Laboratorio. Nunca lanza: si la
 * lectura falla, el agente sigue con el resto de su conocimiento.
 */
export async function memoriaDeEdificios(organizationId: string): Promise<string> {
  try {
    const db = getDb();
    const edificios = await db
      .select()
      .from(schema.edificio)
      .where(
        scoped(
          schema.edificio.organizationId,
          organizationId,
          eq(schema.edificio.memoriaAgente, true)
        )
      )
      .orderBy(asc(schema.edificio.nombre));
    if (edificios.length === 0) return "";
    const unidades = await db
      .select()
      .from(schema.departamento)
      .where(
        scoped(
          schema.departamento.organizationId,
          organizationId,
          inArray(
            schema.departamento.edificioId,
            edificios.map((e) => e.id)
          )
        )
      )
      .orderBy(asc(schema.departamento.piso), asc(schema.departamento.unidad));
    const porEdificio = new Map<string, DepartamentoDto[]>();
    for (const u of unidades) {
      const lista = porEdificio.get(u.edificioId) ?? [];
      lista.push(aDepartamento(u));
      porEdificio.set(u.edificioId, lista);
    }
    return renderMemoriaAgente(
      edificios.map((e) => ({
        nombre: e.nombre,
        direccion: e.direccion,
        estado: e.estado,
        enVenta: e.enVenta,
        notasAgente: e.notasAgente,
        horarioVisitas: e.horarioVisitas ?? null,
        unidades: porEdificio.get(e.id) ?? [],
      }))
    );
  } catch (err) {
    console.error("[memoria] no se pudieron leer los edificios", err);
    return "";
  }
}
