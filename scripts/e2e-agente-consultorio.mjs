/**
 * v11 — Self-test de lo que el CRM corrige del agente en un consultorio.
 *
 * 1. El «Listo, tu cita quedó confirmada…» fijo de Nea se cambia por el aviso
 *    del cliente (`agente.turnoPedido`) y la conversación pasa a una persona.
 * 2. Una plantilla que el agente ya escribió no sale dos veces.
 * 3. Si contesta una persona desde el CRM (`chat.pausarIaAlResponder`), la IA
 *    se apaga en ese chat y el bot ya no puede hablar ahí (409 ai_paused).
 *
 * Hace de Nea (con BOT_API_KEY) y de Meta: levanta un Graph falso en :4599.
 * La app tiene que arrancar apuntando ahí y con un CLIENTE_CONFIG de
 * consultorio que tenga esas dos opciones:
 *   META_GRAPH_BASE_URL=http://localhost:4599 pnpm start
 *   node --env-file=.env scripts/e2e-agente-consultorio.mjs
 * Sale con 1 si algo falla. Borra lo que crea.
 */
import { readFileSync } from "node:fs";
import { createCipheriv, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.E2E_PASSWORD ?? "prueba-prueba-123";
const KEY = process.env.BOT_API_KEY;
const RUN = Date.now().toString(36).slice(-5);
let fallas = 0;
const ok = (n, c, d = "") => {
  console.log(`${c ? "✓" : "✗"} ${n}${c || !d ? "" : ` — ${d}`}`);
  if (!c) fallas++;
};

// Graph falso: cada envío devuelve un id.
let enviados = 0;
const graph = createServer((req, res) => {
  let cuerpo = "";
  req.on("data", (c) => (cuerpo += c));
  req.on("end", () => {
    enviados++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.falso.${RUN}.${enviados}` }] }));
  });
});
await new Promise((r) => graph.listen(4599, r));

let cookie = "";
async function api(ruta, { method = "GET", body, bot = false } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: BASE,
      ...(bot ? { "x-api-key": KEY } : cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length && !bot) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const texto = await res.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json };
}

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const creados = { contactos: [], cred: false };
let org = "";
try {
  [{ id: org }] = await sql`select id from organization order by created_at limit 1`;
  const [duena] = await sql`select u.email from member m join "user" u on u.id = m.user_id where m.organization_id = ${org} order by m.created_at limit 1`;
  ok("entra la dueña", (await api("/api/auth/sign-in/email", { method: "POST", body: { email: duena.email, password: PASSWORD } })).status === 200);

  let [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  if (!cred) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", Buffer.from(process.env.ENCRYPTION_KEY, "base64"), iv);
    const cif = Buffer.concat([c.update("tok-v11", "utf8"), c.final()]);
    await sql`insert into meta_credentials (id, organization_id, waba_id, phone_number_id, token_cipher, token_iv, token_tag, status)
      values (${`mc_v11${RUN}`}, ${org}, 'WABA-V11', ${`PN-V11-${RUN}`}, ${cif.toString("base64")}, ${iv.toString("base64")}, ${c.getAuthTag().toString("base64")}, 'connected')`;
    creados.cred = true;
  }

  // Dos chats reales (no de prueba) con la IA prendida y un mensaje del paciente reciente.
  async function chat(nombre) {
    const ct = `ct_v11${RUN}${creados.contactos.length}`;
    const cv = `cv_v11${RUN}${creados.contactos.length}`;
    await sql`insert into contact (id, organization_id, wa_identity, phone, name) values (${ct}, ${org}, ${`54911${RUN}${creados.contactos.length}`}, ${`54911${RUN}`}, ${nombre})`;
    await sql`insert into conversation (id, organization_id, contact_id, ai_enabled, last_inbound_at, last_message_at) values (${cv}, ${org}, ${ct}, true, now(), now())`;
    creados.contactos.push(ct);
    return cv;
  }

  // 1. El aviso fijo de Nea al reservar.
  const cv1 = await chat(`Paciente Uno ${RUN}`);
  let r = await api("/api/bot/messages", {
    method: "POST",
    bot: true,
    body: { conversationId: cv1, text: "Listo, tu cita quedó confirmada para jueves 10 de diciembre, 12:00 con el Dr. Leandro Azize." },
  });
  ok("el bot manda el aviso de turno", r.status === 200, JSON.stringify(r.json));
  const [m1] = await sql`select text as body from message where conversation_id = ${cv1} and direction = 'out' order by created_at desc limit 1`;
  ok(
    "sale el aviso del consultorio, no «confirmada»",
    m1?.body === "Perfecto, le dejamos pedido el turno para el jueves 10 de diciembre, 12:00 con el Dr. Leandro Azize. Le pasamos sus datos a la secretaría, que se lo confirma por este medio.",
    m1?.body
  );
  const [c1] = await sql`select ai_enabled, handoff_at, handoff_resumen from conversation where id = ${cv1}`;
  ok("y la conversación pasa a la secretaría", c1.ai_enabled === false && c1.handoff_at !== null, JSON.stringify(c1));
  // Gracia (`agente.graciaTrasDerivarMin`): la respuesta del paciente al
  // «le pasamos su consulta» no queda colgada.
  r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cv1, text: "Sí, mañana desde las 8 le escribe la secretaría." } });
  ok("recién derivado, el bot todavía contesta (gracia)", r.status === 200, JSON.stringify(r.json));
  r = await api(`/api/bot/context?conversationId=${cv1}`, { bot: true });
  ok("y el cerebro la ve encendida mientras dura", r.json?.conversation?.aiEnabled === true, JSON.stringify(r.json?.conversation));
  await sql`update conversation set handoff_at = now() - interval '10 minutes', last_message_at = now() - interval '10 minutes' where id = ${cv1}`;
  r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cv1, text: "¿Algo más?" } });
  ok("pasada la gracia sin mensajes, el bot ya no habla en ese chat", r.status === 409 && r.json?.error?.code === "ai_paused", JSON.stringify(r.json));

  // 1b. Dentro de la gracia, si escribe una persona, la IA se calla igual.
  const cvG = await chat(`Paciente Gracia ${RUN}`);
  await sql`update conversation set handoff_at = now(), handoff_reason = 'modelo', ai_enabled = false where id = ${cvG}`;
  r = await api(`/api/conversations/${cvG}/messages`, { method: "POST", body: { text: "Hola, soy Carolina." } });
  r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cvG, text: "Le escribe la secretaría." } });
  ok("si contestó una persona, no hay gracia", r.status === 409, String(r.status));

  // 2. Una respuesta cualquiera del bot pasa igual, y la plantilla no se repite.
  const cv2 = await chat(`Paciente Dos ${RUN}`);
  const [plant] = await sql`select atajo, texto from quick_reply where organization_id = ${org} and para_agente = true limit 1`.catch(() => []);
  if (plant) {
    r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cv2, text: `${plant.texto}\n\n¿Le sirve? [plantilla:${plant.atajo}]` } });
    const [m2] = await sql`select text as body from message where conversation_id = ${cv2} and direction = 'out' order by created_at desc limit 1`;
    ok("la plantilla que el agente ya escribió no sale dos veces", r.status === 200 && m2?.body.split(plant.texto.trim()).length === 2, m2?.body);
  } else {
    r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cv2, text: "Hola, ¿cómo le va?" } });
    ok("una respuesta normal del bot sale igual", r.status === 200);
  }
  const [c2] = await sql`select ai_enabled from conversation where id = ${cv2}`;
  ok("una respuesta normal no apaga la IA", c2.ai_enabled === true);

  // 3. Contesta una persona desde el CRM.
  r = await api(`/api/conversations/${cv2}/messages`, { method: "POST", body: { text: "Hola, soy Carolina de la secretaría." } });
  ok("la secretaría contesta desde el CRM", r.status === 200, JSON.stringify(r.json));
  const [c3] = await sql`select ai_enabled, handoff_at from conversation where id = ${cv2}`;
  ok("la IA se apaga en ese chat (sin marcarlo derivado)", c3.ai_enabled === false && c3.handoff_at === null, JSON.stringify(c3));
  r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cv2, text: "Le pasamos su consulta." } });
  ok("el bot ya no puede hablar encima de la secretaría", r.status === 409, String(r.status));

  // 4. Seguimientos: fuera de horario esperan; una respuesta sale siempre.
  const horario = JSON.parse(readFileSync(new URL("../clientes/consultorio-prueba.json", import.meta.url), "utf8")).agente?.seguimiento;
  if (horario) {
    const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit" }).format(new Date());
    const abierto = hhmm >= horario.desde && hhmm < horario.hasta;
    const cvS = await chat(`Paciente Callado ${RUN}`);
    const salientes = async () => (await sql`select text from message where conversation_id = ${cvS} and direction = 'out' order by created_at`).map((m) => m.text);
    r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cvS, text: "Una respuesta." } });
    ok("una respuesta sale a cualquier hora", r.status === 200 && (await salientes()).length === 1);
    await sql`update conversation set last_inbound_at = now() - interval '4 hours', last_message_at = now() - interval '239 minutes' where id = ${cvS}`;
    r = await api("/api/bot/messages", { method: "POST", bot: true, body: { conversationId: cvS, text: "Cuando guste retomamos." } });
    if (abierto) {
      ok("en horario, el seguimiento sale", r.status === 200 && r.json?.status !== "scheduled" && (await salientes()).length === 2, JSON.stringify(r.json));
      await sql`update agent_profile set enabled = true where organization_id = ${org}`;
      const guardar = (id, texto, extra = sql`now()`) => sql`update conversation set seguimiento_texto = ${texto}, seguimiento_para = now(), seguimiento_guardado_at = ${extra}, last_message_at = now() - interval '5 hours' where id = ${id}`;
      const cvT = await chat(`Paciente Contesto ${RUN}`);
      await guardar(cvS, "Quedaron los horarios que le pasamos.");
      await guardar(cvT, "No tiene que salir.");
      await sql`update conversation set last_message_at = now() + interval '1 minute' where id = ${cvT}`;
      for (let i = 0; i < 75 && (await salientes()).length < 3; i++) await new Promise((x) => setTimeout(x, 1000));
      ok("el que esperaba sale cuando abre", (await salientes()).at(-1) === "Quedaron los horarios que le pasamos.", JSON.stringify(await salientes()));
      const [t] = await sql`select (select count(*)::int from message where conversation_id = ${cvT}) as n, seguimiento_para from conversation where id = ${cvT}`;
      ok("si mientras tanto alguien escribió, no sale", t.n === 0 && t.seguimiento_para === null, JSON.stringify(t));
    } else {
      const [g] = await sql`select seguimiento_texto, seguimiento_para > now() as futuro from conversation where id = ${cvS}`;
      ok("fuera de horario, el seguimiento espera", r.json?.status === "scheduled" && (await salientes()).length === 1 && g.seguimiento_texto === "Cuando guste retomamos." && g.futuro === true, JSON.stringify({ r: r.json, g }));
    }
  }
} catch (err) {
  console.log("✗ error:", err);
  fallas++;
} finally {
  if (creados.contactos.length) {
    await sql`delete from message where conversation_id in (select id from conversation where contact_id in ${sql(creados.contactos)})`.catch(() => {});
    await sql`delete from tarea where conversation_id in (select id from conversation where contact_id in ${sql(creados.contactos)})`.catch(() => {});
    await sql`delete from conversation where contact_id in ${sql(creados.contactos)}`.catch(() => {});
    await sql`delete from oportunidad where contact_id in ${sql(creados.contactos)}`.catch(() => {});
    await sql`delete from contact where id in ${sql(creados.contactos)}`.catch(() => {});
  }
  if (creados.cred) await sql`delete from meta_credentials where organization_id = ${org}`.catch(() => {});
  await sql.end();
  graph.close();
  console.log(fallas ? `\n${fallas} falla(s)` : "\nTodo verde");
  process.exit(fallas ? 1 : 0);
}
