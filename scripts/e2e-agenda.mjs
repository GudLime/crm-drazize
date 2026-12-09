/**
 * v11 — Self-test de la agenda del consultorio (072, bandera TURNOS).
 *
 * Contra la app real, como la recepción y como el cerebro: horarios fijos por
 * profesional (con los de primera vez), paso propio, la duración de un tipo
 * con cada profesional, los turnos del agente en Preagenda y su confirmación,
 * el sobreturno (que no ocupa), la duración elegida con el arrastre, el
 * origen, Asistió, Ausente, Deshacer (que no pisa un horario ya dado),
 * Cancelar, las vistas Día, Semana y Mes, Próximo turno libre y un feriado.
 *
 * Uso: app corriendo con TURNOS=on, BOT_API_KEY, un CLIENTE_CONFIG de
 * consultorio con la etapa `visito` visible y la BD migrada:
 *   node --env-file=.env scripts/e2e-agenda.mjs
 * Sale con 1 si algo falla. Borra lo que crea y deja la configuración como estaba.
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
function habil(desde) {
  let f = desde;
  while ([0, 6].includes(diaSemana(f))) f = sumar(f, 1);
  return f;
}
const DIA = habil(sumar(hoyBA(), 4));
const OTRO_DIA = habil(sumar(DIA, 1));
const utc = (fecha, hora) => {
  const [h, m] = hora.split(":").map(Number);
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCHours(h + 3, m);
  return d.toISOString();
};
const horaBA = (iso) => {
  const d = new Date(Date.parse(iso) - 3 * 3_600_000);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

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

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const sufijo = Math.random().toString(36).slice(2, 8);
const creados = { contactos: [], conversaciones: [], bloqueos: [], oportunidades: [] };
let configPrevia = null;

const SEMANA = (franjas) => Object.fromEntries(["mon", "tue", "wed", "thu", "fri"].map((d) => [d, franjas]));
const fijo = (hora, minutos, tipos) => ({ hora, minutos, tipos });
const P = "Primera consulta";
const C = "Control";
const MANANA = [
  fijo("08:00", 15, [C, P]),
  fijo("08:15", 15, [C]),
  fijo("08:30", 15, [C]),
  fijo("08:45", 30, [P]),
  fijo("09:15", 15, [C]),
  fijo("09:30", 15, [C, P]),
  fijo("09:45", 15, [C]),
  fijo("10:00", 30, [P]),
  fijo("10:30", 30, [P]),
  fijo("11:00", 15, [C]),
  fijo("11:15", 30, [P]),
  fijo("11:45", 30, [P]),
  fijo("12:15", 15, [C]),
  fijo("12:30", 15, [C]),
  fijo("12:45", 15, [C]),
];

try {
  const [{ id: org }] = await sql`select id from organization limit 1`;
  const [duenia] = await sql`
    select u.email from member m join "user" u on u.id = m.user_id
    where m.organization_id = ${org} order by m.created_at limit 1`;
  let r = await api("/api/auth/sign-in/email", { method: "POST", body: { email: duenia.email, password: PASSWORD } });
  ok("login de la dueña de la instancia", r.status === 200, JSON.stringify(r.json));

  // ── Configuración: horarios fijos, paso propio, duración por profesional ──
  r = await api("/api/turnos/configuracion");
  configPrevia = r.json;
  const idDe = (nombre) => configPrevia?.profesionales?.find((p) => p.nombre === nombre)?.id ?? null;
  const tipoIdDe = (nombre) => configPrevia?.tipos?.find((t) => t.nombre === nombre)?.id ?? null;
  r = await api("/api/turnos/configuracion", {
    method: "PUT",
    body: {
      ajustes: { zonaHoraria: ZONA, anticipacionDias: 30, avisoMinutos: 120, pasoMinutos: 15, agenteEnPreagenda: true },
      profesionales: [
        { id: idDe("Dr. Leandro Azize"), nombre: "Dr. Leandro Azize", horario: SEMANA([{ start: "08:00", end: "12:45" }]), grilla: SEMANA(MANANA), pasoMinutos: null, activo: true },
        { id: idDe("Dra. Ana Prueba"), nombre: "Dra. Ana Prueba", horario: SEMANA([{ start: "08:00", end: "12:00" }]), grilla: null, pasoMinutos: 30, activo: true },
      ],
      tipos: [
        { id: tipoIdDe(P), nombre: P, duracionMinutos: 30, porDefecto: true, profesionales: [] },
        { id: tipoIdDe(C), nombre: C, duracionMinutos: 30, porDefecto: false, profesionales: [], duraciones: { "Dr. Leandro Azize": 15 }, honorarioCentavos: 9_000_000, honorarios: { "Dr. Leandro Azize": 11_000_000 } },
      ],
    },
  });
  ok("guarda horarios fijos, paso propio y duración por profesional", r.status === 200, JSON.stringify(r.json));
  const azize = r.json?.profesionales?.find((p) => p.nombre === "Dr. Leandro Azize");
  const ana = r.json?.profesionales?.find((p) => p.nombre === "Dra. Ana Prueba");
  const primera = r.json?.tipos?.find((t) => t.nombre === P);
  const control = r.json?.tipos?.find((t) => t.nombre === C);
  ok("la grilla vuelve con los tipos por nombre", azize?.grilla?.thu?.length === 15 && azize.grilla.thu[3].tipos.join() === P, JSON.stringify(azize?.grilla?.thu?.slice(0, 4)));
  ok("el control dura 15 con Azize y 30 con los demás", control?.duraciones?.["Dr. Leandro Azize"] === 15 && control?.duracionMinutos === 30, JSON.stringify(control));
  ok("el paso propio queda guardado", ana?.pasoMinutos === 30, JSON.stringify(ana));
  ok("v11 — el valor del control con Azize queda aparte del general", control?.honorarios?.["Dr. Leandro Azize"] === 11_000_000 && control?.honorarioCentavos === 9_000_000, JSON.stringify(control));

  r = await api("/api/turnos/configuracion", {
    method: "PUT",
    body: {
      ajustes: { zonaHoraria: ZONA, anticipacionDias: 30, avisoMinutos: 120, pasoMinutos: 15 },
      profesionales: [{ nombre: "X", horario: {}, grilla: { mon: [fijo("08:00", 30, []), fijo("08:15", 15, [])] }, activo: true }],
      tipos: [],
    },
  });
  ok("horarios fijos que se pisan: 422 que dice cuáles", r.status === 422 && /8:00 y 8:15/.test(r.json?.error?.message ?? ""), JSON.stringify(r.json));

  // ── La vista Día ──────────────────────────────────────────────────────
  r = await api(`/api/turnos/dia?fecha=${DIA}`);
  const dAzize = r.json?.profesionales?.find((p) => p.id === azize.id);
  const dAna = r.json?.profesionales?.find((p) => p.id === ana.id);
  ok("Azize: 15 lugares fijos, todos libres", dAzize?.usaGrilla && dAzize.celdas.length === 15 && dAzize.celdas.every((c) => c.libre), JSON.stringify(dAzize?.celdas?.length));
  ok("Ana: cada 30 minutos de 8 a 12 son 8 lugares", dAna?.celdas?.length === 8 && /cada 30 min/.test(dAna.horarioTexto), JSON.stringify(dAna?.horarioTexto));
  ok("la ventana va de 8 a 13", r.json?.ventana?.desde === 480 && r.json?.ventana?.hasta === 780, JSON.stringify(r.json?.ventana));

  // ── El agente: horarios de primera vez y Preagenda ─────────────────────
  const nueva = async (marca) => {
    const contacto = `ct_e2eag${sufijo}${marca}`;
    const conv = `cv_e2eag${sufijo}${marca}`;
    await sql`insert into contact (id, organization_id, name, wa_identity)
      values (${contacto}, ${org}, ${`Paciente ${marca} ${sufijo}`}, ${`54911${Math.floor(1e7 + Math.random() * 9e7)}`})`;
    await sql`insert into conversation (id, organization_id, contact_id) values (${conv}, ${org}, ${contacto})`;
    creados.contactos.push(contacto);
    creados.conversaciones.push(conv);
    return { contacto, conv };
  };
  const a = await nueva("a");
  await bot("/api/bot/ficha", { method: "PUT", body: { conversationId: a.conv, ficha: { profesional: "Azize", tipo_consulta: "primera vez", nombre: `Graciela ${sufijo}` } } });
  r = await bot(`/api/bot/availability?conversationId=${a.conv}&date=${DIA}&limit=20&perDay=20`);
  const primeras = (r.json?.slots ?? []).map((s) => horaBA(s.startUtc));
  ok("primera vez con Azize: solo en los horarios que la admiten", primeras.join() === "8:00,8:45,9:30,10:00,10:30,11:15,11:45", primeras.join());
  ok("…y cada una dura 30 minutos", (r.json?.slots ?? []).every((s) => Date.parse(s.endUtc) - Date.parse(s.startUtc) === 30 * 60_000));
  const b = await nueva("b");
  await bot("/api/bot/ficha", { method: "PUT", body: { conversationId: b.conv, ficha: { profesional: "Azize", tipo_consulta: "control" } } });
  r = await bot(`/api/bot/availability?conversationId=${b.conv}&date=${DIA}&limit=20&perDay=20`);
  const controles = r.json?.slots ?? [];
  ok("control con Azize: 15 minutos, nunca en un horario de primera vez", controles.length === 10 && controles.every((s) => Date.parse(s.endUtc) - Date.parse(s.startUtc) === 15 * 60_000) && !controles.some((s) => horaBA(s.startUtc) === "8:45"), controles.map((s) => horaBA(s.startUtc)).join());

  r = await bot("/api/bot/profile");
  if (r.status !== 404) {
    ok("con Preagenda, el agente avisa que falta la confirmación", (r.json?.profile?.instructions ?? "").includes("queda pendiente"));
    ok("el agente lee la duración del control con cada uno", (r.json?.kb ?? "").includes("Control en el consultorio: dura 15 minutos con Dr. Leandro Azize y 30 minutos con Dra. Ana Prueba."), (r.json?.kb ?? "").slice(-600));
  }

  r = await bot(`/api/bot/availability?conversationId=${a.conv}&date=${DIA}&limit=20&perDay=20`);
  r = await bot("/api/bot/bookings", { method: "POST", body: { conversationId: a.conv, startUtc: utc(DIA, "08:45") } });
  ok("el agente reserva la primera de las 8:45", r.status === 201, JSON.stringify(r.json));
  const [deIA] = await sql`select t.id, t.oportunidad_id, o.estado from turno t join oportunidad o on o.id = t.oportunidad_id where t.contact_id = ${a.contacto}`;
  if (deIA) creados.oportunidades.push(deIA.oportunidad_id);
  ok("el turno del agente entra en Preagenda", deIA?.estado === "visito", JSON.stringify(deIA));

  r = await api(`/api/turnos/${deIA?.id}/estado`, { method: "PATCH", body: { accion: "confirmar" } });
  ok("la recepción lo confirma", r.status === 200 && r.json?.estado === "reservo", JSON.stringify(r.json));
  r = await api(`/api/turnos/${deIA?.id}/estado`, { method: "PATCH", body: { accion: "confirmar" } });
  ok("confirmar dos veces: 409", r.status === 409, JSON.stringify(r.json));

  // ── Sobreturno y rango elegido ─────────────────────────────────────────
  const manual = async (body) => {
    const res = await api("/api/turnos", { method: "POST", body: { forzarHorario: true, ...body } });
    if (res.json?.turno?.oportunidadId) creados.oportunidades.push(res.json.turno.oportunidadId);
    if (res.json?.turno?.contactId) creados.contactos.push(res.json.turno.contactId);
    return res;
  };
  r = await manual({ nombre: `Encima ${sufijo}`, profesionalId: azize.id, tipoId: control.id, inicio: utc(DIA, "08:45") });
  ok("encima de un turno sin marcar sobreturno: 409", r.status === 409 && r.json?.error?.code === "sin_lugar", JSON.stringify(r.json));
  r = await manual({ nombre: `Sobreturno ${sufijo}`, profesionalId: azize.id, tipoId: control.id, inicio: utc(DIA, "08:45"), sobreturno: true });
  ok("como sobreturno entra encima", r.status === 201 && r.json?.turno?.sobreturno === true && r.json?.turno?.duracionMinutos === 15, JSON.stringify(r.json));

  r = await manual({ nombre: `Rango ${sufijo}`, profesionalId: ana.id, tipoId: primera.id, inicio: utc(DIA, "09:00"), duracionMinutos: 45, origen: "Google Ads" });
  const rango = r.json?.turno;
  ok("el rango arrastrado define la duración (45 min)", r.status === 201 && rango?.duracionMinutos === 45, JSON.stringify(r.json));
  const [op] = await sql`select origen from oportunidad where id = ${rango?.oportunidadId ?? ""}`;
  ok("el origen queda en la consulta", op?.origen === "Google Ads", JSON.stringify(op));
  r = await manual({ nombre: `Sobre libre ${sufijo}`, profesionalId: ana.id, tipoId: primera.id, inicio: utc(DIA, "11:00"), sobreturno: true });
  ok("un sobreturno en un hueco libre", r.status === 201, JSON.stringify(r.json));

  r = await api(`/api/turnos/dia?fecha=${DIA}`);
  const celdasAna = r.json?.profesionales?.find((p) => p.id === ana.id)?.celdas ?? [];
  const libre = (h) => celdasAna.find((c) => horaBA(c.inicio) === h)?.libre;
  ok("los 45 minutos ocupan las 9:00 y las 9:30", libre("9:00") === false && libre("9:30") === false && libre("10:00") === true, JSON.stringify(celdasAna.map((c) => [horaBA(c.inicio), c.libre])));
  ok("el sobreturno no ocupa: las 11:00 siguen libres", libre("11:00") === true);
  const sobre = r.json?.profesionales?.find((p) => p.id === azize.id)?.turnos?.find((t) => t.sobreturno);
  ok("la vista del día marca el sobreturno y el estado", sobre?.estado === "reservo" && sobre?.desde === 525, JSON.stringify(sobre));

  // ── Asistió, Ausente, Deshacer y Cancelar ───────────────────────────────
  r = await api(`/api/turnos/${rango?.id}/estado`, { method: "PATCH", body: { accion: "asistio" } });
  ok("Asistió", r.status === 200 && r.json?.estado === "compro", JSON.stringify(r.json));
  r = await api(`/api/turnos/${rango?.id}/estado`, { method: "PATCH", body: { accion: "deshacer" } });
  ok("Deshacer vuelve a Confirmado", r.status === 200 && r.json?.estado === "reservo", JSON.stringify(r.json));
  r = await api(`/api/turnos/${rango?.id}/estado`, { method: "PATCH", body: { accion: "ausente" } });
  ok("Ausente (Cancela con su motivo)", r.status === 200 && r.json?.estado === "perdido", JSON.stringify(r.json));
  r = await manual({ nombre: `Ocupa ${sufijo}`, profesionalId: ana.id, tipoId: primera.id, inicio: utc(DIA, "09:00") });
  const ocupa = r.json?.turno;
  ok("Ausente libera el horario: otro paciente lo toma", r.status === 201, JSON.stringify(r.json));
  r = await api(`/api/turnos/${rango?.id}/estado`, { method: "PATCH", body: { accion: "deshacer" } });
  ok("Deshacer no pisa el horario que ya se dio: 409", r.status === 409 && r.json?.error?.code === "sin_lugar", JSON.stringify(r.json));
  r = await api(`/api/turnos/${ocupa?.id}/estado`, { method: "PATCH", body: { accion: "cancelar" } });
  ok("Cancelar", r.status === 200 && r.json?.estado === "perdido", JSON.stringify(r.json));

  // ── Semana y Mes ──────────────────────────────────────────────────────
  r = await api(`/api/turnos/semana?fecha=${DIA}`);
  const dia = r.json?.dias?.find((d) => d.fecha === DIA);
  ok("la semana va de lunes a viernes", r.json?.dias?.length === 5 && diaSemana(r.json.dias[0].fecha) === 1, JSON.stringify(r.json?.dias?.map((d) => d.fecha)));
  const nombresAna = dia?.profesionales?.find((p) => p.id === ana.id)?.turnos?.map((t) => t.nombre) ?? [];
  ok("el día de la semana no muestra lo cancelado", !nombresAna.includes(`Ocupa ${sufijo}`) && nombresAna.includes(`Rango ${sufijo}`), nombresAna.join());
  ok("la atención de Azize ese día va de 8 a 13", JSON.stringify(dia?.profesionales?.find((p) => p.id === azize.id)?.atencion) === JSON.stringify([{ desde: 480, hasta: 780 }]));

  r = await api("/api/turnos/bloqueos", { method: "POST", body: { desdeFecha: OTRO_DIA, hastaFecha: OTRO_DIA, motivo: `Feriado ${sufijo}` } });
  if (r.json?.bloqueo?.id) creados.bloqueos.push(r.json.bloqueo.id);
  r = await api(`/api/turnos/mes?mes=${DIA.slice(0, 7)}`);
  const enMes = r.json?.dias?.find((d) => d.fecha === DIA);
  const mAzize = enMes?.profesionales?.find((p) => p.id === azize.id);
  const mAna = enMes?.profesionales?.find((p) => p.id === ana.id);
  ok("el mes: Azize con 15 lugares y 2 dados (el sobreturno cuenta)", mAzize?.capacidad === 15 && mAzize?.dados === 2, JSON.stringify(mAzize));
  ok("…6 primeras libres (la de las 8:45 está dada)", mAzize?.escasos?.find((e) => e.nombre === P)?.n === 6, JSON.stringify(mAzize?.escasos));
  ok("Ana: 8 lugares, sin tipos con horario propio", mAna?.capacidad === 8 && mAna?.escasos?.length === 0, JSON.stringify(mAna));
  if (OTRO_DIA.slice(0, 7) === DIA.slice(0, 7)) {
    const fer = r.json?.dias?.find((d) => d.fecha === OTRO_DIA);
    ok("un bloqueo del consultorio por el día entero es un feriado", fer?.feriado === `Feriado ${sufijo}` && fer?.profesionales?.length === 0, JSON.stringify(fer));
  }

  // ── Próximo turno libre ─────────────────────────────────────────────────
  r = await api(`/api/turnos/proximos?tipoId=${primera.id}&profesionalId=${azize.id}`);
  const proximos = r.json?.libres ?? [];
  ok("próximo libre: tres primeras con Azize, en horarios de primera vez", proximos.length === 3 && proximos.every((l) => ["8:00", "8:45", "9:30", "10:00", "10:30", "11:15", "11:45"].includes(horaBA(l.inicio)) && l.duracionMinutos === 30), JSON.stringify(proximos));
  r = await api(`/api/turnos/proximos?tipoId=${control.id}`);
  ok("con cualquiera, cada uno con su duración", (r.json?.libres ?? []).every((l) => l.duracionMinutos === (l.profesionalId === azize.id ? 15 : 30)), JSON.stringify(r.json));

  // ── v11: valores, Hoy, tablero, paciente y Resultados ───────────────────
  r = await api(`/api/turnos/${sobre?.id}/estado`, { method: "PATCH", body: { accion: "asistio" } });
  ok("v11 — el sobreturno asiste", r.status === 200 && r.json?.estado === "compro", JSON.stringify(r.json));
  r = await api(`/api/turnos/paciente/${sobre?.contactId}`);
  ok(
    "v11 — el paciente: asistió una vez, con Azize, y quedó lo que pagó con él",
    r.status === 200 && r.json?.asistencias === 1 && r.json?.doctorHabitual === "Dr. Leandro Azize" && r.json?.turnos?.[0]?.importeCentavos === 11_000_000,
    JSON.stringify(r.json)
  );
  r = await api(`/api/turnos/${sobre?.id}/estado`, { method: "PATCH", body: { accion: "deshacer" } });
  const [sinImporte] = await sql`select importe_centavos from turno where id = ${sobre?.id ?? ""}`;
  ok("v11 — deshacer borra el importe", r.status === 200 && sinImporte?.importe_centavos === null, JSON.stringify(sinImporte));
  r = await api(`/api/turnos/${sobre?.id}/estado`, { method: "PATCH", body: { accion: "asistio" } });

  r = await api("/api/hoy");
  ok(
    "v11 — Hoy responde con preagendas, confirmaciones y el estado de la plantilla",
    r.status === 200 && Array.isArray(r.json?.preagendas) && Array.isArray(r.json?.confirmaciones) && typeof r.json?.plantilla?.estado === "string",
    JSON.stringify(r.json?.plantilla)
  );
  r = await api("/api/hoy/confirmaciones", { method: "POST" });
  ok("v11 — sin plantilla aprobada no se manda nada: 409", r.status === 409 && r.json?.error?.code === "plantilla_no_lista", JSON.stringify(r.json));

  r = await api("/api/turnos/abiertos");
  ok("v11 — el tablero trae los turnos abiertos con su doctor", r.status === 200 && (r.json?.turnos ?? []).some((t) => t.profesional && (t.estado === "visito" || t.estado === "reservo")), JSON.stringify(r.json?.turnos?.slice(0, 2)));

  r = await api(`/api/contacts?pagina=1&q=${encodeURIComponent(`Sobreturno ${sufijo}`)}`);
  const fila = r.json?.items?.[0];
  ok("v11 — Pacientes: último turno y doctor en la lista", r.status === 200 && fila?.turnos?.doctor === "Dr. Leandro Azize" && Boolean(fila?.turnos?.ultimo), JSON.stringify(fila?.turnos));

  r = await api(`/api/analytics/turnos?desde=${DIA}&hasta=${DIA}`);
  const azizeRes = r.json?.porDoctor?.find((d) => d.nombre === "Dr. Leandro Azize");
  ok("v11 — Resultados: lo cobrado y las asistencias por doctor", r.status === 200 && (azizeRes?.cobradoCentavos ?? 0) >= 11_000_000 && (azizeRes?.vinieron ?? 0) >= 1, JSON.stringify(r.json?.porDoctor));

  // v2 — Cancela pide motivo, igual que No calificado (con `cierresConMotivo` del cliente).
  r = await api(`/api/oportunidades/${sobre?.oportunidadId}/estado`, { method: "PATCH", body: { estado: "perdido" } });
  ok("v2 — Cancela sin motivo no se guarda", r.status === 422, JSON.stringify(r.json));
  r = await api(`/api/oportunidades/${sobre?.oportunidadId}/estado`, { method: "PATCH", body: { estado: "perdido", motivoCierre: "Presupuesto insuficiente" } });
  ok("v2 — Cancela con uno de los motivos se guarda", r.status === 200 && r.json?.estado === "perdido", JSON.stringify(r.json));

  r = await api("/api/agent/encendido");
  ok("v11 — el interruptor de la IA responde su estado", r.status === 200 && typeof r.json?.enabled === "boolean", JSON.stringify(r.json));
} catch (err) {
  ok("sin excepciones", false, String(err?.stack ?? err));
} finally {
  if (configPrevia?.ajustes) {
    const r = await api("/api/turnos/configuracion", {
      method: "PUT",
      body: {
        ajustes: configPrevia.ajustes,
        profesionales: configPrevia.profesionales.map((p) => ({ ...p, grilla: p.grilla ?? {}, pasoMinutos: p.pasoMinutos ?? null })),
        tipos: configPrevia.tipos.map((t) => ({ ...t, duraciones: t.duraciones ?? {}, honorarios: t.honorarios ?? {} })),
      },
    });
    ok("deja la configuración como estaba", r.status === 200, JSON.stringify(r.json));
  }
  if (creados.oportunidades.length) await sql`delete from oportunidad where id = any(${creados.oportunidades})`;
  if (creados.bloqueos.length) await sql`delete from turno_bloqueo where id = any(${creados.bloqueos})`;
  if (creados.conversaciones.length) await sql`delete from conversation where id = any(${creados.conversaciones})`;
  if (creados.contactos.length) await sql`delete from contact where id = any(${creados.contactos})`;
  await sql.end();
  console.log(fallas ? `\n${fallas} falla(s)` : "\nTodo verde");
  process.exit(fallas ? 1 : 0);
}
