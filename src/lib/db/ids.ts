import { customAlphabet } from "nanoid";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const nano = customAlphabet(alphabet, 20);

const prefixes = {
  organization: "org",
  member: "mem",
  contact: "ct",
  conversation: "cv",
  message: "msg",
  lead: "ld",
  stage: "stg",
  leadStageEvent: "lse",
  credentials: "cred",
  agentProfile: "agp",
  kbEntry: "kb",
  template: "tpl",
  testRun: "run",
  testCase: "case",
  mediaAsset: "ma",
  // 015 — motor de agenda
  calendarSettings: "cal",
  booking: "bk",
  offeredSlot: "ofs",
  zoomCredentials: "zcred",
  googleCredentials: "gcred",
  // 016 — atribución de anuncios
  adAttribution: "att",
  conversionEvent: "cve",
  capiSettings: "capi",
  // Ajustes → IA (issue #85)
  aiCredentials: "aicred",
  // 021 — despacho al cerebro
  dispatch: "dsp",
  // 026 — el aviso de que una conversación se eliminó
  olvido: "olv",
  // 047 — eventos de webhook guardados antes de procesarse
  webhookEvent: "whe",
  // 049 — respuestas rápidas
  quickReply: "qr",
  quickReplyAdjunto: "qra",
  // 050 — notas internas del hilo
  conversationNote: "nota",
  // Ventas de la constructora
  edificio: "edi",
  departamento: "dpt",
  oportunidad: "opt",
  tareaVenta: "trv",
  // 0059 — Plantillas de tareas sugeridas
  tareaPlantilla: "tpl",
  // War — leads de formularios (Make)
  oportunidadLead: "olead",
  oportunidadEvento: "oev",
  // War — historial de instrucciones del agente
  instruccionVersion: "inv",
  // War 0035 — orígenes de las oportunidades
  origenOportunidad: "ori",
  // Motor de objetos personalizados (0038)
  motorObjeto: "mob",
  motorCampo: "mca",
  motorRelacion: "mre",
  /** Registros de los objetos que crea el motor (`obj_<clave>`). */
  registro: "reg",
  motorCambio: "mcb",
  /** Una importación de CSV: agrupa sus cambios en el historial. */
  lote: "lot",
  motorRegla: "mrg",
  motorArchivo: "arc",
  /** 0046 — Una vista guardada (pestaña con filtros). */
  vistaGuardada: "vis",
  // 071 — reservas de restaurante
  reserva: "res",
  reservaHorario: "rho",
  reservaCupo: "rcu",
  reservaCierre: "rci",
  reservaSector: "rse",
  // 072 — turnos de consultorio
  turno: "tur",
  turnoProfesional: "tpr",
  turnoTipo: "tti",
  turnoBloqueo: "tbl",
  turnoOfrecido: "tof",
  // 073 — leads de la web
  leadWeb: "lw",
  leadWebConversion: "lwc",
} as const;

export type IdKind = keyof typeof prefixes;

export function newId(kind: IdKind): string {
  return `${prefixes[kind]}_${nano()}`;
}
