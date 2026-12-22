/**
 * 072 — Self-test de los turnos de consultorio.
 *
 * Hace de cerebro (Nea) contra la app real: lee el perfil y el conocimiento,
 * escribe la ficha, consulta horarios y reserva por `/api/bot/*` con el
 * contrato de siempre. Y hace de secretaria: Ajustes → Turnos, la vista del
 * día, Asistió y Ausente, alta manual, reprogramar y bloqueos. Cubre el camino
 * feliz y los infelices: profesional pedido, profesional que no existe, tipo
 * que no da, duraciones distintas, reparto entre dos profesionales, carrera por
 * el mismo hueco, horario no ofrecido, bloqueo de un día, mover por el bot y
 * una conversación del Laboratorio que no ocupa horario.
 *
 * Uso: app corriendo con TURNOS=on, BOT_API_KEY, un CLIENTE_CONFIG de
 * consultorio (inmobiliario: false) y la BD migrada:
 *   node --env-file=.env scripts/e2e-turnos.mjs
 * La dueña de la instancia entra con la contraseña de E2E_PASSWORD (por
 * defecto «prueba-prueba-123»). Sale con 1 si algo falla. Borra lo que crea.
 */
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY;
const PASSWORD = process.env.E2E_PASSWORD ?? "prueba-prueba-123";
const ZONA = "America/Argentina/Buenos_Aires";
let fallas = 0;
const ok = (nombre, cond, detalle = "") => {
  console.log(`${cond ? "✓" : "✗"} ${nombre}${cond || !detalle ? "" : ` — ${detalle}`}`);
  if (!cond) fallas++;
};
if (!BOT_KEY || !process.env.DATABASE_URL) {
  console.log("✗ faltan BOT_API_KEY o DATABASE_URL en el entorno");
  process.exit(1);
}

const hoyBA = () => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date());
function sumar(fecha, dias) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const diaSemana = (fecha) => new Date(`${fecha}T12:00:00Z`).getUTCDay();
/** El primer día hábil (lunes a viernes) desde `desde` días adelante. */
function habil(desde) {
  let f = sumar(hoyBA(), desde);
  while ([0, 6].includes(diaSemana(f))) f = sumar(f, 1);
  return f;
}
const DIA = habil(3);
/** El día hábil siguiente a DIA. */
const OTRO_DIA = (() => {
  let f = sumar(DIA, 1);
  while ([0, 6].includes(diaSemana(f))) f = sumar(f, 1);
  return f;
})();
const SABADO = (() => {
  let f = sumar(hoyBA(), 2);
  while (diaSemana(f) !== 6) f = sumar(f, 1);
  return f;
})();
/** Hora de Buenos Aires (UTC-3) a ISO UTC. */
const utc = (fecha, hora) => {
  const [h, m] = hora.split(":").map(Number);
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCHours(h + 3, m);
  return d.toISOString();
};
const mismo = (a, b) => Date.parse(a) === Date.parse(b);

let cookie = "";
async function api(ruta, { method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function bot(ruta, { method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: { "content-type": "application/json", "x-api-key": BOT_KEY },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const huecos = (conv, extra = "") => bot(`/api/bot/availability?conversationId=${conv}${extra}`);
const reservar = (conv, startUtc, notes) =>
  bot("/api/bot/bookings", { method: "POST", body: { conversationId: conv, startUtc, ...(notes ? { notes } : {}) } });
const ficha = (conv, f) => bot("/api/bot/ficha", { method: "PUT", body: { conversationId: conv, ficha: f } });

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const sufijo = Math.random().toString(36).slice(2, 8);
const creados = { contactos: [], conversaciones: [], bloqueos: [] };

const HORARIO = {
  mon: [{ start: "08:00", end: "12:00" }],
  tue: [{ start: "08:00", end: "12:00" }],
  wed: [{ start: "08:00", end: "12:00" }],
  thu: [{ start: "08:00", end: "12:00" }],
  fri: [{ start: "08:00", end: "12:00" }],
};

try {
  const [{ id: org }] = await sql`select id from organization limit 1`;
  const [duenia] = await sql`
    select u.email from member m join "user" u on u.id = m.user_id
    where m.organization_id = ${org} order by m.created_at limit 1`;
  let r = await api("/api/auth/sign-in/email", { method: "POST", body: { email: duenia.email, password: PASSWORD } });
  ok("login de la dueña de la instancia", r.status === 200, JSON.stringify(r.json));

  // ── Ajustes → Turnos ──────────────────────────────────────────────────
  r = await api("/api/turnos/configuracion");
  const previos = r.json?.profesionales ?? [];
  const idDe = (nombre) => previos.find((p) => p.nombre === nombre)?.id ?? null;
  const tiposPrevios = r.json?.tipos ?? [];
  const tipoIdDe = (nombre) => tiposPrevios.find((t) => t.nombre === nombre)?.id ?? null;
  r = await api("/api/turnos/configuracion", {
    method: "PUT",
    body: {
      ajustes: {
        zonaHoraria: ZONA,
        anticipacionDias: 30,
        avisoMinutos: 120,
        pasoMinutos: 20,
        direccion: "Av. Santa Fe 1179, 3° A, Recoleta",
        comoLlegar: null,
        coberturas: "Solo particular, con factura para reintegro",
        edades: "De 4 a 90 años",
        politicaCancelacion: null,
      },
      profesionales: [
        { id: idDe("Dr. Leandro Azize"), nombre: "Dr. Leandro Azize", especialidad: null, horario: HORARIO, activo: true },
        { id: idDe("Dra. Ana Prueba"), nombre: "Dra. Ana Prueba", especialidad: "Clínica médica", horario: HORARIO, activo: true },
      ],
      tipos: [
        { id: tipoIdDe("Primera consulta"), nombre: "Primera consulta", duracionMinutos: 40, honorarioCentavos: 2500000, porDefecto: true, profesionales: [] },
        { id: tipoIdDe("Control"), nombre: "Control", duracionMinutos: 20, honorarioCentavos: null, porDefecto: false, profesionales: ["Dr. Leandro Azize"] },
      ],
    },
  });
  ok("guarda Ajustes → Turnos", r.status === 200 && r.json?.profesionales?.length === 2 && r.json?.tipos?.length === 2, JSON.stringify(r.json));
  const azize = r.json.profesionales.find((p) => p.nombre === "Dr. Leandro Azize")?.id;
  const ana = r.json.profesionales.find((p) => p.nombre === "Dra. Ana Prueba")?.id;
  const primera = r.json.tipos.find((t) => t.nombre === "Primera consulta");
  const control = r.json.tipos.find((t) => t.nombre === "Control");
  ok("el tipo dice sus profesionales por nombre", JSON.stringify(control?.profesionales) === JSON.stringify(["Dr. Leandro Azize"]), JSON.stringify(control));

  r = await api("/api/turnos/configuracion", {
    method: "PUT",
    body: {
      ajustes: { zonaHoraria: ZONA, anticipacionDias: 30, avisoMinutos: 120, pasoMinutos: 20 },
      profesionales: [{ nombre: "X", horario: { mon: [{ start: "10:00", end: "09:00" }] }, activo: true }],
      tipos: [],
    },
  });
  ok("un horario mal cargado: 422 que dice por qué", r.status === 422 && /Lunes/.test(r.json?.error?.message ?? ""), JSON.stringify(r.json));

  // ── Conversaciones ───────────────────────────────────────────────────
  const nueva = async (marca, isTest = false) => {
    const contacto = `ct_e2etu${sufijo}${marca}`;
    const conv = `cv_e2etu${sufijo}${marca}`;
    await sql`insert into contact (id, organization_id, name, wa_identity)
      values (${contacto}, ${org}, ${`Paciente ${marca} ${sufijo}`}, ${`54911${Math.floor(1e7 + Math.random() * 9e7)}`})`;
    await sql`insert into conversation (id, organization_id, contact_id, is_test) values (${conv}, ${org}, ${contacto}, ${isTest})`;
    creados.contactos.push(contacto);
    creados.conversaciones.push(conv);
    return { contacto, conv };
  };

  // ── Lo que lee el agente ──────────────────────────────────────────────
  r = await bot("/api/bot/profile");
  if (r.status === 404) {
    ok("la instancia tiene perfil de agente", false, "sin perfil: créalo en la pantalla Agente");
  } else {
    const kb = r.json?.kb ?? "";
    const instr = r.json?.profile?.instructions ?? "";
    ok("el conocimiento trae los datos del consultorio", kb.includes("### Consultorio") && kb.includes("Dirección del consultorio: Av. Santa Fe 1179, 3° A, Recoleta"), kb.slice(-800));
    ok("…con el horario de cada profesional", kb.includes("Horario de atención de Dr. Leandro Azize: lunes a viernes de 8 a 12."));
    ok("…y los tipos con duración y honorario", kb.includes("Primera consulta en el consultorio: dura 40 minutos.") && kb.includes("Valor de Primera consulta en el consultorio: $25.000.") && kb.includes("Control en el consultorio: dura 20 minutos y la da Dr. Leandro Azize."));
    ok("las instrucciones piden tipo y profesional en la ficha", instr.includes('clave "tipo_consulta"') && instr.includes('clave "profesional"') && instr.includes("guardia"));
    ok("un consultorio no recibe las reglas inmobiliarias ni las de reservas", !instr.includes("edificios_interes") && !instr.includes('clave "personas"'));
  }

  // ── Consultar ─────────────────────────────────────────────────────────
  r = await bot("/api/bot/availability");
  ok("sonda sin conversación: 422 (hay agenda)", r.status === 422, String(r.status));

  const sinFicha = await nueva("a");
  r = await huecos(sinFicha.conv, `&date=${DIA}`);
  const slotsA = r.json?.slots ?? [];
  ok("sin ficha ofrece el día con el tipo por defecto (40 min)", r.status === 200 && r.json?.query?.status === "available" && slotsA.length > 0 && slotsA.every((s) => Date.parse(s.endUtc) - Date.parse(s.startUtc) === 40 * 60_000), JSON.stringify(r.json?.query));
  ok("cada hueco dice con quién es y no se repite el instante", slotsA.every((s) => / con Dr/.test(s.label)) && new Set(slotsA.map((s) => s.startUtc)).size === slotsA.length, JSON.stringify(slotsA.slice(0, 3)));
  ok("el primer hueco es a las 8:00 y el último entra entero antes de las 12", mismo(slotsA[0]?.startUtc, utc(DIA, "08:00")) && Date.parse(slotsA.at(-1)?.endUtc) <= Date.parse(utc(DIA, "12:00")), JSON.stringify([slotsA[0], slotsA.at(-1)]));
  r = await huecos(sinFicha.conv, `&date=${SABADO}`);
  ok("un sábado sin atención: sin huecos y status closed", r.status === 200 && r.json?.slots?.length === 0 && r.json?.query?.status === "closed", JSON.stringify(r.json?.query));
  r = await huecos(sinFicha.conv, `&date=${sumar(hoyBA(), 60)}`);
  ok("más allá de la anticipación: beyond_horizon", r.json?.query?.status === "beyond_horizon", JSON.stringify(r.json?.query));

  const conAna = await nueva("b");
  await ficha(conAna.conv, { profesional: "la doctora Ana" });
  r = await huecos(conAna.conv, `&date=${DIA}`);
  ok("con profesional en la ficha, solo huecos de ese profesional", r.status === 200 && r.json?.slots?.length > 0 && r.json.slots.every((s) => s.label.endsWith("con Dra. Ana Prueba")), JSON.stringify(r.json?.slots?.slice(0, 2)));

  const inexistente = await nueva("c");
  await ficha(inexistente.conv, { profesional: "Dr. House" });
  r = await huecos(inexistente.conv, `&date=${DIA}`);
  ok("un profesional que no existe: 409 derivar que nombra a los que atienden", r.status === 409 && r.json?.error?.code === "derivar" && r.json.error.message.includes("Dra. Ana Prueba") && Array.isArray(r.json?.slots), JSON.stringify(r.json));

  await ficha(conAna.conv, { tipo_consulta: "control" });
  r = await huecos(conAna.conv, `&date=${DIA}`);
  ok("un tipo que ese profesional no da: 409 derivar", r.status === 409 && r.json?.error?.code === "derivar", JSON.stringify(r.json));

  // ── Etapas y reserva ─────────────────────────────────────────────────
  const real = await nueva("d");
  r = await api(`/api/contacts/${real.contacto}/oportunidad`, { method: "POST", body: {} });
  const opPrevia = r.json?.abierta?.id;
  ok("el lead tiene su turno en Recibido", r.status < 300 && r.json?.abierta?.estado === "recibido", JSON.stringify(r.json?.abierta));
  r = await bot("/api/bot/stage", { method: "POST", body: { conversationId: real.conv, stage: "Conoce información" } });
  ok("la IA lo mueve a Conoce información", r.status === 200 && r.json?.changed === true, `${r.status} ${JSON.stringify(r.json)}`);

  await ficha(real.conv, { profesional: "Azize", tipo_consulta: "Seguimiento", nombre: `Ana Gómez ${sufijo}` });
  r = await huecos(real.conv, `&date=${DIA}`);
  const ofertaReal = r.json?.slots ?? [];
  const nueve = ofertaReal.find((s) => mismo(s.startUtc, utc(DIA, "08:40")));
  ok("control con Azize: huecos de 20 minutos con él", ofertaReal.length > 0 && ofertaReal.every((s) => Date.parse(s.endUtc) - Date.parse(s.startUtc) === 20 * 60_000 && s.label.endsWith("con Dr. Leandro Azize")) && nueve, JSON.stringify(ofertaReal.slice(0, 3)));

  r = await reservar(real.conv, utc(DIA, "08:50"));
  ok("un horario que no se ofreció: 409 slot_not_offered", r.status === 409 && r.json?.error?.code === "slot_not_offered", JSON.stringify(r.json));

  r = await reservar(real.conv, nueve.startUtc, "Trae estudios");
  ok("reserva lo ofrecido: 201 con la etiqueta", r.status === 201 && r.json?.bookingId && r.json?.label?.endsWith("con Dr. Leandro Azize"), JSON.stringify(r.json));
  let [fila] = await sql`
    select t.profesional_id, t.tipo_nombre, t.duracion_minutos, t.nombre, t.canal, t.notas, t.conversation_id, o.estado, o.id as op
    from turno t join oportunidad o on o.id = t.oportunidad_id where t.id = ${r.json?.bookingId ?? ""}`;
  ok(
    "el turno quedó con Azize, Control, 20 minutos y lo de la ficha",
    fila && fila.profesional_id === azize && fila.tipo_nombre === "Control" && fila.duracion_minutos === 20 && fila.nombre === `Ana Gómez ${sufijo}` &&
      fila.canal === "whatsapp" && fila.notas === "Trae estudios" && fila.conversation_id === real.conv && fila.estado === "reservo",
    JSON.stringify(fila)
  );
  ok("se confirmó la oportunidad que ya tenía el lead, no otra", fila?.op === opPrevia, JSON.stringify({ fila: fila?.op, opPrevia }));
  r = await reservar(real.conv, nueve.startUtc);
  ok("la oferta se limpia al reservar: repetir da slot_not_offered", r.status === 409 && r.json?.error?.code === "slot_not_offered", JSON.stringify(r.json));

  // ── Reparto: Azize ya tiene un turno ese día ──────────────────────────
  const otra = await nueva("e");
  r = await huecos(otra.conv, `&date=${DIA}`);
  const deOtra = r.json?.slots ?? [];
  const ochoCuarenta = deOtra.find((s) => mismo(s.startUtc, utc(DIA, "08:40")));
  ok("sin profesional pedido, el hueco ocupado de Azize se ofrece con Ana", ochoCuarenta?.label?.endsWith("con Dra. Ana Prueba"), JSON.stringify(ochoCuarenta));
  ok("y con menos turnos ese día, Ana va primero en todo el día", deOtra.every((s) => s.label.endsWith("con Dra. Ana Prueba")), JSON.stringify(deOtra.slice(0, 3)));
  r = await reservar(otra.conv, ochoCuarenta.startUtc);
  [fila] = await sql`select profesional_id, tipo_nombre from turno where id = ${r.json?.bookingId ?? ""}`;
  ok("reserva con quien se ofreció (Ana, primera consulta)", r.status === 201 && fila?.profesional_id === ana && fila?.tipo_nombre === "Primera consulta", JSON.stringify({ r: r.json, fila }));
  const turnoAna = r.json?.bookingId;

  // ── Carrera por el mismo hueco ───────────────────────────────────────
  const c1 = await nueva("f");
  const c2 = await nueva("g");
  for (const c of [c1, c2]) await ficha(c.conv, { profesional: "Leandro Azize", tipo_consulta: "Primera consulta" });
  const o1 = (await huecos(c1.conv, `&date=${DIA}`)).json?.slots ?? [];
  const o2 = (await huecos(c2.conv, `&date=${DIA}`)).json?.slots ?? [];
  const once = o1.find((s) => mismo(s.startUtc, utc(DIA, "11:00")));
  ok("los dos ven libre a Azize a las 11:00", once && o2.some((s) => mismo(s.startUtc, utc(DIA, "11:00"))), JSON.stringify({ o1: o1.length, o2: o2.length }));
  const [ra, rb] = await Promise.all([reservar(c1.conv, once.startUtc), reservar(c2.conv, once.startUtc)]);
  const ganadoras = [ra, rb].filter((x) => x.status === 201);
  const perdedora = [ra, rb].find((x) => x.status !== 201);
  ok("dos reservas a la vez: gana una sola", ganadoras.length === 1, JSON.stringify([ra.status, rb.status]));
  ok(
    "la otra recibe 409 slot_taken con alternativas que no incluyen las 11:00",
    perdedora?.status === 409 && perdedora.json?.error?.code === "slot_taken" && perdedora.json.slots.length > 0 &&
      perdedora.json.slots.every((s) => !mismo(s.startUtc, once.startUtc) && s.label.endsWith("con Dr. Leandro Azize")),
    JSON.stringify(perdedora?.json)
  );
  const [{ n: alas11 }] = await sql`select count(*)::int n from turno where organization_id = ${org} and profesional_id = ${azize} and inicio = ${once.startUtc}`;
  ok("en la base hay un solo turno de Azize a las 11:00", alas11 === 1, String(alas11));

  // ── Un sobreturno queda ocupando si se cancela el turno de abajo ───────
  {
    const alta = (nombre, extra = {}) =>
      api("/api/turnos", {
        method: "POST",
        body: { nombre: `${nombre} ${sufijo}`, telefono: `+54 9 11 ${Math.floor(4000 + Math.random() * 2999)}-${Math.floor(1000 + Math.random() * 8999)}`, profesionalId: azize, tipoId: primera.id, inicio: utc(DIA, "10:00"), forzarHorario: true, ...extra },
      });
    const abajo = (await alta("Abajo")).json?.turno;
    const encima = (await alta("Encima", { sobreturno: true })).json?.turno;
    creados.contactos.push(abajo?.contactId, encima?.contactId);
    const c3 = await nueva("s");
    await ficha(c3.conv, { profesional: "Leandro Azize", tipo_consulta: "Primera consulta" });
    const ofrece10 = async () => ((await huecos(c3.conv, `&date=${DIA}`)).json?.slots ?? []).some((s) => mismo(s.startUtc, utc(DIA, "10:00")));
    r = await api(`/api/turnos/${abajo?.id}/estado`, { method: "PATCH", body: { accion: "cancelar" } });
    ok("se cancela el turno que tenía un sobreturno encima", Boolean(encima?.id) && r.status === 200, JSON.stringify({ abajo, encima, r: r.json }));
    ok("el agente no ofrece ese horario: lo tiene el sobreturno", !(await ofrece10()));
    const [oferta] = await sql`select id from turno_ofrecido where conversation_id = ${c3.conv} limit 1`;
    await sql`update turno_ofrecido set inicio = ${utc(DIA, "10:00")} where id = ${oferta?.id ?? ""}`;
    r = await reservar(c3.conv, utc(DIA, "10:00"));
    ok("y si ya lo había ofrecido, tampoco lo reserva (slot_taken)", r.status === 409 && r.json?.error?.code === "slot_taken", JSON.stringify(r.json));
    r = await api(`/api/turnos/${encima?.id}/estado`, { method: "PATCH", body: { accion: "cancelar" } });
    ok("cancelado también el sobreturno, el horario vuelve a ofrecerse", r.status === 200 && (await ofrece10()), JSON.stringify(r.json));
    const ids = [abajo?.id, encima?.id].filter(Boolean);
    const ops = await sql`delete from turno where id in ${sql(ids)} returning oportunidad_id`;
    await sql`delete from oportunidad where id in ${sql(ops.map((o) => o.oportunidad_id))}`;
  }

  // ── Bloqueo de un día ────────────────────────────────────────────────
  r = await api("/api/turnos/bloqueos", { method: "POST", body: { profesionalId: azize, desdeFecha: OTRO_DIA, hastaFecha: OTRO_DIA, motivo: "Congreso" } });
  ok("bloquea a Azize un día entero", r.status === 201 && r.json?.bloqueo?.id, JSON.stringify(r.json));
  if (r.json?.bloqueo?.id) creados.bloqueos.push(r.json.bloqueo.id);
  r = await huecos(c1.conv, `&date=${OTRO_DIA}`);
  ok("ese día no hay huecos de Azize (lleno, no cerrado)", r.status === 200 && r.json?.slots?.length === 0 && r.json?.query?.status === "full", JSON.stringify(r.json?.query));
  r = await huecos(otra.conv, `&date=${OTRO_DIA}`);
  ok("sin profesional pedido, ese día los huecos son de Ana", r.json?.slots?.length > 0 && r.json.slots.every((s) => s.label.endsWith("con Dra. Ana Prueba")), JSON.stringify(r.json?.slots?.slice(0, 2)));
  r = await bot("/api/bot/profile");
  ok("el agente sabe que Azize no atiende ese día", (r.json?.kb ?? "").includes("Dr. Leandro Azize no atiende el") && (r.json?.kb ?? "").includes("(Congreso)"), (r.json?.kb ?? "").slice(-400));

  // ── Semana bloqueada: el reparto salta al primer día con lugar ─────────
  const finSemana = sumar(hoyBA(), 6);
  r = await api("/api/turnos/bloqueos", { method: "POST", body: { profesionalId: null, desdeFecha: hoyBA(), hastaFecha: finSemana, motivo: "Agenda completa" } });
  const bloqueoSemana = r.json?.bloqueo?.id;
  ok("bloquea la semana del consultorio", r.status === 201 && Boolean(bloqueoSemana), JSON.stringify(r.json));
  r = await huecos(otra.conv);
  const delPrimero = r.json?.slots?.[0]?.startUtc ?? "";
  ok(
    "sin fecha pedida, los huecos arrancan después del bloqueo (no vuelve vacío)",
    r.status === 200 && r.json?.slots?.length > 0 && delPrimero.slice(0, 10) > finSemana,
    JSON.stringify({ n: r.json?.slots?.length, primero: delPrimero, query: r.json?.query })
  );
  if (bloqueoSemana) await sql`delete from turno_bloqueo where id = ${bloqueoSemana}`;

  // ── La secretaria: el día, Asistió, Ausente, alta manual, reprogramar ──
  r = await api(`/api/turnos/dia?fecha=${DIA}`);
  const colAzize = r.json?.profesionales?.find((p) => p.id === azize);
  const colAna = r.json?.profesionales?.find((p) => p.id === ana);
  ok("la vista del día trae a los dos con sus turnos y franjas", r.status === 200 && colAzize?.turnos?.length === 2 && colAna?.turnos?.length === 1 && colAzize.franjas?.[0]?.start === "08:00", JSON.stringify(r.json?.profesionales?.map((p) => [p.nombre, p.turnos.length])));
  const delReal = colAzize?.turnos?.find((t) => t.hora === "08:40");
  ok("cada turno dice hora, tipo y paciente", delReal?.tipoNombre === "Control" && delReal?.nombre === `Ana Gómez ${sufijo}` && delReal?.estado === "reservo", JSON.stringify(delReal));

  r = await api(`/api/oportunidades/${delReal?.oportunidadId}/estado`, { method: "PATCH", body: { estado: "compro" } });
  ok("la secretaria marca Asistió", r.status === 200 && r.json?.estado === "compro", JSON.stringify(r.json));
  r = await api(`/api/turnos/${delReal?.id}`, { method: "PATCH", body: { inicio: utc(DIA, "10:00") } });
  ok("un turno que ya asistió no se reprograma", r.status === 409 && r.json?.error?.code === "turno_cerrado", JSON.stringify(r.json));

  // v11 — Ausente es «Cancela» con el motivo «No asistió al turno».
  r = await api(`/api/turnos/${colAna?.turnos?.[0]?.id}/estado`, { method: "PATCH", body: { accion: "ausente" } });
  ok("la secretaria marca Ausente", r.status === 200 && r.json?.estado === "perdido", JSON.stringify(r.json));
  // conAna quedó con tipo Control (Ana no lo da): se mira con otra conversación.
  const conAna2 = await nueva("h");
  await ficha(conAna2.conv, { profesional: "Ana" });
  r = await huecos(conAna2.conv, `&date=${DIA}`);
  ok("Ausente libera el horario: Ana vuelve a tener las 8:40", r.json?.slots?.some((s) => mismo(s.startUtc, utc(DIA, "08:40"))), JSON.stringify(r.json?.slots?.slice(0, 4)));

  r = await api("/api/turnos", {
    method: "POST",
    body: { nombre: `Telefónico ${sufijo}`, telefono: `+54 9 11 ${Math.floor(4000 + Math.random() * 2999)}-${Math.floor(1000 + Math.random() * 8999)}`, profesionalId: ana, tipoId: primera.id, inicio: utc(DIA, "10:00") },
  });
  ok("alta manual por teléfono: 201", r.status === 201 && r.json?.turno?.id, JSON.stringify(r.json));
  const manual = r.json?.turno;
  if (manual?.contactId) creados.contactos.push(manual.contactId);
  r = await api("/api/turnos", { method: "POST", body: { nombre: `Encima ${sufijo}`, profesionalId: ana, tipoId: primera.id, inicio: utc(DIA, "10:20"), forzarHorario: true } });
  ok("encima de otro turno no se puede ni forzando: 409 sin_lugar", r.status === 409 && r.json?.error?.code === "sin_lugar", JSON.stringify(r.json));
  r = await api("/api/turnos", { method: "POST", body: { nombre: `Tarde ${sufijo}`, profesionalId: ana, tipoId: primera.id, inicio: utc(DIA, "13:00") } });
  ok("fuera del horario sin forzar: 409 sin_lugar", r.status === 409 && r.json?.error?.code === "sin_lugar", JSON.stringify(r.json));
  r = await api("/api/turnos", { method: "POST", body: { nombre: `Tarde ${sufijo}`, profesionalId: ana, tipoId: primera.id, inicio: utc(DIA, "13:00"), forzarHorario: true } });
  ok("fuera del horario forzando (lo decide la secretaria): 201", r.status === 201, JSON.stringify(r.json));
  if (r.json?.turno?.contactId) creados.contactos.push(r.json.turno.contactId);
  r = await api("/api/turnos", { method: "POST", body: { nombre: `Control ${sufijo}`, profesionalId: ana, tipoId: control.id, inicio: utc(DIA, "09:20") } });
  ok("un tipo que el profesional no da, tampoco a mano: 409", r.status === 409 && r.json?.error?.code === "tipo_no_lo_da", JSON.stringify(r.json));

  r = await api(`/api/turnos/${manual?.id}`, { method: "PATCH", body: { inicio: utc(DIA, "13:10") } });
  ok("reprogramar encima de otro: 409 sin_lugar", r.status === 409 && r.json?.error?.code === "sin_lugar", JSON.stringify(r.json));
  r = await api(`/api/turnos/${manual?.id}`, { method: "PATCH", body: { inicio: utc(DIA, "11:20"), profesionalId: ana } });
  // La columna es UTC sin zona: se lee como texto para no depender de la zona de este proceso.
  [fila] = await sql`select to_char(inicio, 'YYYY-MM-DD"T"HH24:MI:SS') as inicio from turno where id = ${manual?.id ?? ""}`;
  ok("reprogramar a un horario libre: 200 y queda movido", r.status === 200 && fila?.inicio === utc(DIA, "11:20").slice(0, 19), JSON.stringify({ r: r.json, fila }));

  r = await api(`/api/turnos/disponibilidad?profesionalId=${ana}&tipoId=${primera.id}&fecha=${DIA}`);
  ok("la disponibilidad para el alta manual no ofrece lo ocupado", r.status === 200 && Array.isArray(r.json?.inicios) && !r.json.inicios.some((i) => mismo(i, utc(DIA, "11:20"))) && r.json.inicios.some((i) => mismo(i, utc(DIA, "08:40"))), JSON.stringify(r.json));

  r = await bot("/api/bot/bookings", { method: "PATCH", body: { conversationId: real.conv, startUtc: utc(DIA, "10:00") } });
  ok("mover un turno por el bot: 409 derivar", r.status === 409 && r.json?.error?.code === "derivar", JSON.stringify(r.json));

  // ── Turnera y datos del turno ─────────────────────────────────────────
  const cfgT = (await api("/api/turnos/configuracion")).json;
  const otroTipo = cfgT.tipos.find((x) => x.id !== primera.id);
  r = await api(`/api/turnos/${manual?.id}/datos`, { method: "PATCH", body: { nombre: `Paciente real ${sufijo}`, ...(otroTipo ? { tipoId: otroTipo.id } : {}), medioPago: "transferencia", notaInterna: "Pide factura a nombre de la madre" } });
  ok("se corrigen los datos del turno y se carga la turnera", r.status === 200, JSON.stringify(r.json));
  let diaT = (await api(`/api/turnos/dia?fecha=${DIA}`)).json;
  let tT = diaT.profesionales.flatMap((p) => p.turnos).find((t) => t.id === manual?.id);
  ok("el día trae nombre, tipo, pago y nota", tT?.nombre === `Paciente real ${sufijo}` && (!otroTipo || tT?.tipoNombre === otroTipo.nombre) && tT?.medioPago === "transferencia" && tT?.notaInterna?.includes("factura") && !tT?.notaRespuesta, JSON.stringify(tT));
  r = await api(`/api/turnos/${manual?.id}/datos`, { method: "PATCH", body: { notaRespuesta: "Ok, la hago yo" } });
  diaT = (await api(`/api/turnos/dia?fecha=${DIA}`)).json;
  tT = diaT.profesionales.flatMap((p) => p.turnos).find((t) => t.id === manual?.id);
  ok("el doctor responde la nota", r.status === 200 && tT?.notaRespuesta === "Ok, la hago yo" && Boolean(tT?.respuestaAt), JSON.stringify(tT));
  await api(`/api/turnos/${manual?.id}/datos`, { method: "PATCH", body: { notaInterna: "Otra cosa" } });
  diaT = (await api(`/api/turnos/dia?fecha=${DIA}`)).json;
  tT = diaT.profesionales.flatMap((p) => p.turnos).find((t) => t.id === manual?.id);
  ok("una nota nueva espera una respuesta nueva", tT?.notaInterna === "Otra cosa" && !tT?.notaRespuesta, JSON.stringify(tT));
  r = await api(`/api/turnos/${manual?.id}/datos`, { method: "PATCH", body: { tipoId: "tti_no_existe" } });
  ok("un tipo que no existe: 422", r.status === 422, JSON.stringify(r.json));
  r = await api(`/api/turnos/${manual?.id}/datos`, { method: "PATCH", body: { medioPago: "cheque" } });
  ok("un medio de pago que no existe: 422", r.status === 422 || r.status === 400, String(r.status));

  // ── Bandeja: con qué doctor se atiende cada chat ─────────────────────
  const [tReal] = await sql`select profesional_id from turno where contact_id = ${real.contacto} order by inicio desc limit 1`;
  let lista = (await api("/api/conversations")).json?.conversations ?? [];
  let cReal = lista.find((c) => c.contact.id === real.contacto);
  ok("el chat muestra el doctor de su último turno", tReal && cReal?.contact?.doctor?.id === tReal.profesional_id && cReal.contact.doctor.aMano === false, JSON.stringify(cReal?.contact));
  const otroDoc = [azize, ana].find((x) => x && x !== tReal?.profesional_id);
  r = await api(`/api/contacts/${real.contacto}`, { method: "PATCH", body: { profesionalId: otroDoc } });
  lista = (await api("/api/conversations")).json?.conversations ?? [];
  cReal = lista.find((c) => c.contact.id === real.contacto);
  ok("la recepción elige otro doctor y gana", r.status === 200 && cReal?.contact?.doctor?.id === otroDoc && cReal.contact.doctor.aMano === true, JSON.stringify(cReal?.contact));
  r = await api(`/api/contacts/${real.contacto}`, { method: "PATCH", body: { profesionalId: "tpr_no_existe" } });
  ok("un doctor que no existe: 422", r.status === 422, String(r.status));
  await api(`/api/contacts/${real.contacto}`, { method: "PATCH", body: { profesionalId: null } });
  lista = (await api("/api/conversations")).json?.conversations ?? [];
  cReal = lista.find((c) => c.contact.id === real.contacto);
  ok("sin elegir, vuelve al de su último turno", cReal?.contact?.doctor?.id === tReal?.profesional_id, JSON.stringify(cReal?.contact));

  r = await api(`/api/contacts/${real.contacto}`, { method: "PATCH", body: { profesionalId: "ninguno" } });
  lista = (await api("/api/conversations")).json?.conversations ?? [];
  cReal = lista.find((c) => c.contact.id === real.contacto);
  ok("«Ninguno» lo deja sin doctor aunque tenga turnos", r.status === 200 && cReal && !cReal.contact.doctor, JSON.stringify(cReal?.contact));
  r = await api("/api/turnos", { method: "POST", body: { nombre: `Vuelve ${sufijo}`, contactId: real.contacto, profesionalId: ana, tipoId: primera.id, inicio: utc(sumar(OTRO_DIA, 14), "10:00"), forzarHorario: true } });
  lista = (await api("/api/conversations")).json?.conversations ?? [];
  cReal = lista.find((c) => c.contact.id === real.contacto);
  ok("con un turno nuevo vuelve a tener doctor", r.status === 201 && cReal?.contact?.doctor?.id === ana, JSON.stringify({ r: r.json, c: cReal?.contact }));

  // ── Editar los datos de un paciente desde su ficha ────────────────────
  {
    const tel = () => `11 ${Math.floor(4000 + Math.random() * 1999)}-${Math.floor(1000 + Math.random() * 8999)}`;
    const editar = (id, body) => api(`/api/contacts/${id}`, { method: "PATCH", body });
    r = await api("/api/turnos", { method: "POST", body: { nombre: `Sin nombre ${sufijo}`, telefono: tel(), profesionalId: azize, tipoId: primera.id, inicio: utc(sumar(OTRO_DIA, 14), "11:00"), forzarHorario: true } });
    const pac = r.json?.turno?.contactId;
    creados.contactos.push(pac);
    let det = (await api(`/api/contacts/${pac}`)).json;
    ok("sin chat, el teléfono se puede editar y dice su doctor", det?.edicion?.telefonoEditable === true && det.edicion.doctorId === azize && det.edicion.doctores.length >= 2, JSON.stringify(det?.edicion));
    const nuevo = tel();
    r = await editar(pac, { name: `Marta Editada ${sufijo}`, email: "marta@ejemplo.com", phone: nuevo, profesionalId: ana });
    det = (await api(`/api/contacts/${pac}`)).json;
    ok("guarda nombre, correo, teléfono y doctor", r.status === 200 && det?.contact?.name === `Marta Editada ${sufijo}` && det.contact.email === "marta@ejemplo.com" && det.contact.phone === `549${nuevo.replace(/\D/g, "")}` && det.edicion.doctorId === ana, JSON.stringify(det));
    const [tp] = await sql`select nombre from turno where contact_id = ${pac}`;
    ok("su turno pasa al nombre nuevo", tp?.nombre === `Marta Editada ${sufijo}`, JSON.stringify(tp));
    const h = (await api(`/api/turnos/paciente/${pac}`)).json;
    ok("el doctor elegido es el habitual", h?.doctorHabitual === "Dra. Ana Prueba", JSON.stringify(h?.doctorHabitual));
    r = await editar(pac, { name: "No se guarda", phone: "123" });
    det = (await api(`/api/contacts/${pac}`)).json;
    ok("un teléfono mal escrito: 422 y no guarda nada", r.status === 422 && det?.contact?.name === `Marta Editada ${sufijo}`, JSON.stringify(r.json));
    r = await api("/api/contacts", { method: "POST", body: { name: `Otra ${sufijo}`, phone: tel() } });
    const otraId = r.json?.contact?.id;
    creados.contactos.push(otraId);
    r = await editar(otraId, { phone: nuevo });
    ok("un teléfono que ya es de otra ficha: 409 y dice de quién", r.status === 409 && r.json?.error?.message?.includes("Marta Editada"), JSON.stringify(r.json));
    r = await editar(otraId, { phone: null });
    det = (await api(`/api/contacts/${otraId}`)).json;
    ok("vacío le saca el teléfono", r.status === 200 && det?.contact?.phone === null, JSON.stringify(det?.contact));
    r = await editar(real.contacto, { phone: tel() });
    ok("con chat de WhatsApp, el teléfono no se cambia: 409", r.status === 409 && r.json?.error?.code === "telefono_del_chat", JSON.stringify(r.json));
  }

  // ── Laboratorio ───────────────────────────────────────────────────────
  const prueba = await nueva("t", true);
  await ficha(prueba.conv, { profesional: "Ana" });
  r = await huecos(prueba.conv, `&date=${DIA}`);
  const dePrueba = r.json?.slots?.[0];
  const [{ n: antes }] = await sql`select count(*)::int n from turno where organization_id = ${org}`;
  r = await reservar(prueba.conv, dePrueba?.startUtc ?? "");
  const [{ n: despues }] = await sql`select count(*)::int n from turno where organization_id = ${org}`;
  ok("una conversación de prueba reserva simulado y no ocupa horario", r.status === 201 && String(r.json?.bookingId).startsWith("prueba_") && antes === despues, JSON.stringify({ body: r.json, antes, despues }));
} catch (err) {
  ok("sin excepciones", false, err?.stack ?? String(err));
} finally {
  const contactos = creados.contactos.filter(Boolean);
  if (contactos.length) {
    const ops = await sql`delete from turno where contact_id in ${sql(contactos)} returning oportunidad_id`;
    if (ops.length) await sql`delete from oportunidad where id in ${sql(ops.map((o) => o.oportunidad_id))}`;
    await sql`delete from oportunidad where contact_id in ${sql(contactos)}`;
  }
  if (creados.bloqueos.length) await sql`delete from turno_bloqueo where id in ${sql(creados.bloqueos)}`;
  if (creados.conversaciones.length) await sql`delete from conversation where id in ${sql(creados.conversaciones)}`;
  if (contactos.length) await sql`delete from contact where id in ${sql(contactos)}`.catch(() => {});
  await sql.end();
}

console.log(fallas ? `\n${fallas} falla(s)` : "\nTodo verde");
process.exit(fallas ? 1 : 0);
